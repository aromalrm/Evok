import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, drafts, messages, threads, users, type Account } from "@/db/schema";
import { isUuid } from "../actions";
import { decrypt, encrypt } from "../crypto";
import { GoogleApiError } from "../google/fetch";
import type { GmailClient } from "../google/gmail";
import { HttpError } from "../http";
import { toPreview } from "../sanitize";
import { parseAddress, parseThread } from "../sync/parse";
import { upsertThread } from "../sync/store";
import type { Drafter } from "./ai";
import { buildReply, buildReplyMime, replyHeaders, type OutgoingFile } from "./mime";
import { recordUsage, requireAiBudget } from "../limits";
import { tasteForDrafts } from "../taste";

export const MAX_POINTS = 4000;
export const MAX_REPLY = 20_000;

export function parseDraftInput(body: unknown): { threadId: string; points: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.threadId !== "string" || !isUuid(b.threadId)) throw new HttpError(400, "invalid_thread_id");
  if (typeof b.points !== "string" || !b.points.trim() || b.points.length > MAX_POINTS) throw new HttpError(400, "invalid_points");
  return { threadId: b.threadId, points: b.points.trim() };
}

/** A reply the user wrote or dictated themselves (D67): kept word for word, no AI. */
export function parseWrittenInput(body: unknown): { threadId: string; text: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.threadId !== "string" || !isUuid(b.threadId)) throw new HttpError(400, "invalid_thread_id");
  return { threadId: b.threadId, ...parseSendInput(b) };
}

export function parseSendInput(body: unknown): { text: string } {
  const text = (body as { text?: unknown } | null)?.text;
  if (typeof text !== "string" || !text.trim() || text.length > MAX_REPLY) throw new HttpError(400, "invalid_text");
  return { text: text.trim() };
}

const dec = (enc: string | null) => {
  if (!enc) return "";
  try {
    return decrypt(enc);
  } catch {
    return "";
  }
};

async function ownedThread(db: Db, userId: string, threadId: string) {
  if (!isUuid(threadId)) throw new HttpError(404, "thread_not_found");
  const [row] = await db
    .select({ thread: threads, account: accounts, user: users })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(and(eq(threads.id, threadId), eq(accounts.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "thread_not_found");
  return row;
}

/**
 * PRD drafting steps 2–3: the thread plus up to 5 of the user's sent emails (same
 * recipient first) go to the model with the user's points. The draft is stored encrypted.
 */
export async function createDraft(db: Db, userId: string, input: { threadId: string; points: string }, drafter: Drafter | null) {
  if (!drafter) throw new HttpError(503, "drafting_not_configured");
  const { thread, account, user } = await ownedThread(db, userId, input.threadId);
  await requireAiBudget(db, userId, "draft");

  const rows = await db.select().from(messages).where(eq(messages.threadId, thread.id)).orderBy(desc(messages.sentAt)).limit(8);
  rows.reverse();
  const other = [...rows].reverse().find((m) => !m.isSentByUser);
  const recipient = parseAddress(other?.from ?? null).email;

  const sentRows = await db
    .select({ to: messages.to, text: messages.bodyTextEnc, html: messages.bodyHtmlEnc })
    .from(messages)
    .where(and(eq(messages.accountId, account.id), eq(messages.isSentByUser, true), sql`${messages.threadId} <> ${thread.id}`))
    .orderBy(
      recipient ? sql`case when position(${recipient} in lower(coalesce(${messages.to}, ''))) > 0 then 0 else 1 end` : sql`1`,
      desc(messages.sentAt),
    )
    .limit(5);

  const taste = await tasteForDrafts(db, userId);
  const text = await drafter.draft({
    userName: user.name,
    userEmail: account.email,
    tone: user.tonePreference,
    taste,
    points: input.points,
    thread: rows.map((m) => ({
      from: m.from ?? "(unknown)",
      isUser: m.isSentByUser,
      date: m.sentAt.toISOString().slice(0, 16).replace("T", " "),
      text: toPreviewKeepLines(dec(m.bodyTextEnc), dec(m.bodyHtmlEnc)),
    })),
    pastEmails: sentRows
      .map((p) => ({ to: p.to ?? "", text: toPreviewKeepLines(dec(p.text), dec(p.html)) }))
      .filter((p) => p.text),
  }, (usage) => recordUsage(db, userId, "draft", usage));
  if (!text) throw new HttpError(422, "draft_declined");

  const [draft] = await db
    .insert(drafts)
    .values({ threadId: thread.id, inputTextEnc: encrypt(input.points), outputTextEnc: encrypt(text), model: drafter.model, promptVersion: drafter.promptVersion })
    .returning({ id: drafts.id });
  // D115: `taste` says whether the user's learned style shaped this draft, for the "Sounds like you" tag.
  return { id: draft.id, text, taste: taste.length > 0 };
}

/**
 * D67: the user's own words as a reply, ready for the same send-once path as an AI draft.
 * No model is called and nothing is sent here.
 */
export async function createWrittenDraft(db: Db, userId: string, input: { threadId: string; text: string }) {
  const { thread } = await ownedThread(db, userId, input.threadId);
  const [draft] = await db
    .insert(drafts)
    .values({ threadId: thread.id, inputTextEnc: encrypt(input.text), outputTextEnc: encrypt(input.text), model: "none", promptVersion: "written" })
    .returning({ id: drafts.id });
  return { id: draft.id, text: input.text };
}

/** Body text for prompts: quoted lines dropped, line breaks kept. */
function toPreviewKeepLines(text: string, html: string): string {
  if (text) return text.split(/\r?\n/).filter((l) => !l.trim().startsWith(">")).join("\n").trim();
  return toPreview(null, html || null, 6000);
}

/**
 * Sends the text the user approved as a reply in the same Gmail thread (PRD F5). A draft is
 * sent at most once: it is claimed ("sending") before the Gmail call and a second send gets 409.
 */
export async function sendDraft(
  db: Db,
  userId: string,
  draftId: string,
  input: { text: string; files?: OutgoingFile[] },
  gmailFor: (a: Account) => GmailClient,
  now = new Date(),
) {
  if (!isUuid(draftId)) throw new HttpError(404, "draft_not_found");
  const [row] = await db
    .select({ draft: drafts })
    .from(drafts)
    .innerJoin(threads, eq(threads.id, drafts.threadId))
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(and(eq(drafts.id, draftId), eq(accounts.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "draft_not_found");
  const { thread, account } = await ownedThread(db, userId, row.draft.threadId);

  const claimed = await db
    .update(drafts)
    .set({ status: "sending", finalTextEnc: encrypt(input.text) })
    .where(and(eq(drafts.id, draftId), eq(drafts.status, "draft")))
    .returning({ id: drafts.id });
  if (claimed.length === 0) throw new HttpError(409, row.draft.status === "sent" ? "already_sent" : "send_in_progress");

  const release = () => db.update(drafts).set({ status: "draft" }).where(eq(drafts.id, draftId));
  const gmail = gmailFor(account);
  let sent: { id: string };
  try {
    const [original] = await db
      .select({ gmailMessageId: messages.gmailMessageId })
      .from(messages)
      .where(and(eq(messages.threadId, thread.id), eq(messages.isSentByUser, false)))
      .orderBy(desc(messages.sentAt))
      .limit(1);
    if (!original) throw new HttpError(409, "nothing_to_reply_to");
    const headers = replyHeaders(await gmail.getMessageHeaders(original.gmailMessageId), thread.subject);
    // D108: a reply with files goes through Gmail's upload endpoint, still in the same thread.
    sent = input.files?.length
      ? await gmail.sendMime(buildReplyMime(account.email, headers, input.text, undefined, input.files), thread.gmailThreadId)
      : await gmail.sendMessage(buildReply(account.email, headers, input.text), thread.gmailThreadId);
  } catch (err) {
    await release();
    if (err instanceof HttpError) throw err;
    if (err instanceof GoogleApiError) throw new HttpError(502, "gmail_error");
    if (err instanceof Error && err.message === "reply has no recipient") throw new HttpError(409, "nothing_to_reply_to");
    throw err;
  }

  await db.update(drafts).set({ status: "sent", sentAt: now, sentGmailMessageId: sent.id }).where(eq(drafts.id, draftId));

  // Show the sent reply in the thread straight away; the next sync would also bring it in.
  try {
    const parsed = parseThread(await gmail.getThread(thread.gmailThreadId));
    if (parsed) await upsertThread(db, account.id, parsed);
  } catch {
    /* the reply is sent; the tick will pick it up */
  }
  return { id: draftId, status: "sent" as const, gmailMessageId: sent.id };
}
