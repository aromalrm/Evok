import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, embeddings, messages, threads } from "@/db/schema";
import { decrypt } from "../crypto";
import { HttpError } from "../http";
import { recordUsage, requireAiBudget } from "../limits";
import type { SearchSource } from "../prompts/search-v1";
import { keepsBody } from "../retention";
import { parseAddress } from "../sync/parse";
import type { Answerer } from "./ai";
import type { Embedder } from "./embed";
import { searchText, TS_CONFIG } from "./text";

export const MAX_QUESTION = 500;
const CANDIDATES = 20;
/** Emails sent to the model. */
export const TOP_K = 8;
const RRF_K = 60;

export type SearchResult = {
  found: boolean;
  answer: string;
  sources: { ref: string; threadId: string; messageId: string; subject: string | null; from: string | null; sentAt: string }[];
};

export const NOT_FOUND = "I couldn't find anything in your mail about that.";

export function parseSearchInput(body: unknown): { question: string } {
  const q = (body as { question?: unknown } | null)?.question;
  if (typeof q !== "string" || !q.trim()) throw new HttpError(400, "invalid_question");
  if (q.length > MAX_QUESTION) throw new HttpError(400, "question_too_long");
  return { question: q.trim() };
}

/** Word query: any of the question's words (stemmed, stop words dropped), best matches first. */
export function toOrQuery(question: string): string | null {
  const words = question
    .toLowerCase()
    .normalize("NFKC")
    .match(/[\p{L}\p{N}]+/gu);
  if (!words) return null;
  const unique = [...new Set(words.filter((w) => w.length > 1))].slice(0, 30);
  return unique.length ? unique.join(" | ") : null;
}

/** Reciprocal rank fusion of ranked id lists. */
export function fuse(lists: string[][], k = RRF_K): string[] {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Keeps citations that name a provided email; returns the answer and the refs it cites, in order. */
export function checkCitations(answer: string, refs: Set<string>): { text: string; cited: string[] } {
  const cited: string[] = [];
  const text = answer
    .replace(/\[(S\d+)\]/g, (m, ref: string) => {
      if (!refs.has(ref)) return "";
      if (!cited.includes(ref)) cited.push(ref);
      return m;
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return { text, cited };
}

const dec = (enc: string | null) => {
  if (!enc) return null;
  try {
    return decrypt(enc);
  } catch {
    return null;
  }
};

/**
 * Reads one message's text from Gmail. Evok keeps only a short preview of mail older than 30 days
 * (D75), so search answers about such mail read the email itself; null when Gmail fails.
 */
export type LiveBody = (m: { accountId: string; gmailThreadId: string; gmailMessageId: string }) => Promise<{ text: string | null; html: string | null } | null>;
const LIVE_BODY_MS = 6_000;

/**
 * PRD F6 / search pipeline: Postgres full-text and pgvector results for this user's account only,
 * fused; the top emails go to the model, which must cite them. An answer that cites nothing it was
 * given is reported as not found, so every claim the user sees links to a message.
 */
export async function searchInbox(
  db: Db,
  userId: string,
  question: string,
  deps: { answerer: Answerer | null; embedder: Embedder | null; liveBody?: LiveBody | null },
): Promise<SearchResult> {
  if (!deps.answerer) throw new HttpError(503, "search_not_configured");
  // Every connected Gmail account (M10).
  const accountIds = (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, userId))).map((a) => a.id);
  if (accountIds.length === 0) throw new HttpError(404, "account_not_found");
  await requireAiBudget(db, userId, "search");

  const lists: string[][] = [];
  const orQuery = toOrQuery(question);
  if (orQuery) {
    // to_tsquery would reject odd input; each word is letters/digits only, so this is safe.
    const tsq = sql`to_tsquery(${TS_CONFIG}::regconfig, ${orQuery})`;
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(inArray(messages.accountId, accountIds), sql`${messages.searchTsv} @@ ${tsq}`))
      .orderBy(sql`ts_rank_cd(${messages.searchTsv}, ${tsq}) desc`, sql`${messages.sentAt} desc`)
      .limit(CANDIDATES);
    lists.push(rows.map((r) => r.id));
  }
  if (deps.embedder) {
    const { vectors, tokens } = await deps.embedder.embed([question], "query");
    await recordUsage(db, userId, "embed", { inputTokens: tokens });
    const v = JSON.stringify(vectors[0]);
    const distance = sql<number>`min(${embeddings.embedding} <=> ${v}::halfvec)`;
    const rows = await db
      .select({ id: embeddings.messageId, distance })
      .from(embeddings)
      // Only vectors from the current model are comparable (D55 switched providers).
      .where(and(inArray(embeddings.accountId, accountIds), eq(embeddings.model, deps.embedder.model)))
      .groupBy(embeddings.messageId)
      .orderBy(distance)
      .limit(CANDIDATES);
    lists.push(rows.map((r) => r.id));
  }

  const top = fuse(lists).slice(0, TOP_K);
  if (top.length === 0) return { found: false, answer: NOT_FOUND, sources: [] };

  const rows = await db
    .select({
      id: messages.id,
      threadId: messages.threadId,
      from: messages.from,
      to: messages.to,
      sentAt: messages.sentAt,
      bodyTextEnc: messages.bodyTextEnc,
      bodyHtmlEnc: messages.bodyHtmlEnc,
      subject: threads.subject,
      accountId: messages.accountId,
      gmailMessageId: messages.gmailMessageId,
      gmailThreadId: threads.gmailThreadId,
    })
    .from(messages)
    .innerJoin(threads, eq(threads.id, messages.threadId))
    .where(and(inArray(messages.accountId, accountIds), inArray(messages.id, top)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = top.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r);

  const live = deps.liveBody;
  const bodies = await Promise.all(
    ordered.map(async (r) => {
      const stored = { text: dec(r.bodyTextEnc), html: dec(r.bodyHtmlEnc) };
      if (!live || keepsBody(r.sentAt)) return stored;
      const timer = new Promise<null>((resolve) => setTimeout(() => resolve(null), LIVE_BODY_MS));
      const fresh = await Promise.race([live(r).catch(() => null), timer]);
      return fresh ?? stored;
    }),
  );
  const sources: SearchSource[] = ordered.map((r, i) => ({
    ref: `S${i + 1}`,
    from: r.from ?? "",
    to: r.to ?? "",
    date: r.sentAt.toISOString().slice(0, 16).replace("T", " "),
    subject: r.subject ?? "",
    text: searchText({ subject: null, from: null, to: null, bodyText: bodies[i].text, bodyHtml: bodies[i].html }),
  }));

  const out = await deps.answerer.answer(question, sources, (usage) => recordUsage(db, userId, "search", usage));
  if (!out) throw new HttpError(422, "search_declined");
  const { text, cited } = checkCitations(out.answer, new Set(sources.map((s) => s.ref)));
  if (!out.found || cited.length === 0) return { found: false, answer: NOT_FOUND, sources: [] };

  return {
    found: true,
    answer: text,
    sources: cited.map((ref) => {
      const r = ordered[Number(ref.slice(1)) - 1];
      return { ref, threadId: r.threadId, messageId: r.id, subject: r.subject, from: parseAddress(r.from).name ?? parseAddress(r.from).email, sentAt: r.sentAt.toISOString() };
    }),
  };
}
