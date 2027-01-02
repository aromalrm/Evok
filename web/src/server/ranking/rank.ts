import "server-only";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, actions, annotations, messages, senderStats, tasks, threads } from "@/db/schema";
import { decrypt, encrypt } from "../crypto";
import { GmailBudgetError } from "../google/budget";
import { isGmailRateLimit } from "../google/fetch";
import type { GmailClient } from "../google/gmail";
import { overTokenCap, recordUsage } from "../limits";
import { buildNotice, NOTIFY_MAX_AGE_MS, notifyThreshold, type Notifier } from "../notify";
import { toPreview } from "../sanitize";
import { parseAddress, parseThread, type ParsedThread } from "../sync/parse";
import { storeThread } from "../sync/store";
import type { Ranker, RankTask } from "./ai";
import { applyRules, clampScore, senderAdjustment } from "./rules";

export const RULES_VERSION = "rules-v1";
const RANK_CONCURRENCY = 4;

export type RankStatus = "existing" | "rules" | "ai" | "invalid" | "no_ranker" | "capped" | "missing";

/** SQL for the id of a thread's newest message. A thread's rank comes from it (D6). */
export const newestMessageId = (threadId: unknown) =>
  sql`(select m.id from ${messages} m where m.thread_id = ${threadId} order by m.sent_at desc, m.id desc limit 1)`;

/** Matches a stored From header against a lowercase address. */
const fromIs = (email: string) =>
  sql`(lower(trim(${messages.from})) = ${email} or position(${`<${email}>`} in lower(${messages.from})) > 0)`;

/**
 * Recounts how often the user replied to (or dismissed without replying) threads from this
 * sender. Computed from stored data each time, so running it twice changes nothing.
 */
export async function refreshSenderStats(db: Db, accountId: string, email: string) {
  const fromSender = sql`exists (select 1 from ${messages} where ${messages.threadId} = ${threads.id} and not ${messages.isSentByUser} and ${fromIs(email)})`;
  const userReplied = sql`exists (select 1 from ${messages} r where r.thread_id = ${threads.id} and r.is_sent_by_user)`;
  const dismissed = sql`exists (select 1 from ${actions} where ${actions.threadId} = ${threads.id} and ${actions.type} = 'done' and ${actions.status} = 'applied')`;
  const [row] = await db
    .select({
      replied: sql<number>`count(*) filter (where ${userReplied})`.mapWith(Number),
      dismissed: sql<number>`count(*) filter (where ${dismissed} and not ${userReplied})`.mapWith(Number),
    })
    .from(threads)
    .where(and(eq(threads.accountId, accountId), fromSender));
  const values = { repliedCount: row?.replied ?? 0, dismissedCount: row?.dismissed ?? 0 };
  await db
    .insert(senderStats)
    .values({ accountId, senderEmail: email, ...values })
    .onConflictDoUpdate({ target: [senderStats.accountId, senderStats.senderEmail], set: { ...values, updatedAt: new Date() } });
  return values;
}

async function userIdForAccount(db: Db, accountId: string): Promise<string | null> {
  const [row] = await db.select({ userId: accounts.userId }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
  return row?.userId ?? null;
}

/**
 * Ranks a thread by its newest message (PRD ranking steps 1–4). Each message is ranked once;
 * a stored annotation is never recomputed, except a placeholder left by a user correction.
 */
export async function rankThread(
  db: Db,
  accountId: string,
  userEmail: string,
  parsed: ParsedThread,
  ranker: Ranker | null,
  notify: Notifier | null = null,
): Promise<RankStatus> {
  const newest = parsed.messages[parsed.messages.length - 1];
  const [row] = await db
    .select({ id: messages.id, threadId: messages.threadId, annotationModel: annotations.model })
    .from(messages)
    .leftJoin(annotations, eq(annotations.messageId, messages.id))
    .where(and(eq(messages.accountId, accountId), eq(messages.gmailMessageId, newest.gmailMessageId)))
    .limit(1);
  if (!row) return "missing";
  if (row.annotationModel && row.annotationModel !== "user") return "existing";

  const sender = parseAddress(newest.from).email;
  const rule = applyRules({
    fromEmail: sender,
    labels: newest.labels,
    isSentByUser: newest.isSentByUser,
    bulkHeaders: newest.bulkHeaders,
  });

  let values: Omit<typeof annotations.$inferInsert, "messageId" | "userScoreOverride">;
  let status: RankStatus;
  let found: RankTask[] = [];
  if (rule) {
    values = { category: rule.category, score: rule.score, summaryEnc: null, dueDate: null, needsReply: false, model: "rules", promptVersion: `${RULES_VERSION}:${rule.reason}` };
    status = "rules";
  } else {
    if (!ranker) return "no_ranker";
    const userId = await userIdForAccount(db, accountId);
    // Over today's AI budget: leave the card unranked; the tick ranks it after the reset.
    if (!userId || (await overTokenCap(db, userId))) return "capped";
    const out = await ranker.rank({
      userEmail,
      from: newest.from,
      to: newest.to,
      cc: newest.cc,
      subject: newest.subject ?? parsed.subject,
      sentAt: newest.sentAt,
      body: toPreview(newest.bodyText, newest.bodyHtml, 6000),
      messageCount: parsed.messages.length,
      userRepliedInThread: parsed.messages.some((m) => m.isSentByUser),
    }, (usage) => recordUsage(db, userId, "rank", usage));
    if (!out) {
      // Declined or invalid output: store a neutral rank so we do not pay to retry it forever.
      values = { category: "fyi", score: 50, summaryEnc: null, dueDate: null, needsReply: false, model: ranker.model, promptVersion: `${ranker.promptVersion}:invalid` };
      status = "invalid";
    } else {
      const stats = sender ? await refreshSenderStats(db, accountId, sender) : null;
      // Mail the user sent themselves holds no tasks for them.
      found = newest.isSentByUser ? [] : (out.tasks ?? []);
      values = {
        category: out.category,
        score: clampScore(out.score + senderAdjustment(stats)),
        summaryEnc: out.summary ? encrypt(out.summary) : null,
        dueDate: out.dueDate,
        needsReply: out.needsReply,
        model: ranker.model,
        promptVersion: ranker.promptVersion,
      };
      status = "ai";
    }
  }

  await db
    .insert(annotations)
    .values({ messageId: row.id, ...values })
    .onConflictDoUpdate({ target: annotations.messageId, set: values });
  if (status === "ai") await saveTasks(db, accountId, row.id, found);

  // PRD F7: a push for new, high-score mail. Each message is ranked once, so it notifies once.
  if (notify && status === "ai" && !row.annotationModel && !newest.isSentByUser && Date.now() - newest.sentAt.getTime() < NOTIFY_MAX_AGE_MS) {
    try {
      const userId = await userIdForAccount(db, accountId);
      const threshold = userId ? await notifyThreshold(db, userId) : null;
      if (userId && threshold !== null && (values.score ?? 0) >= threshold) {
        await notify(
          userId,
          buildNotice(row.threadId, {
            from: parseAddress(newest.from),
            subject: newest.subject ?? parsed.subject,
            summary: values.summaryEnc ? decrypt(values.summaryEnc) : null,
            dueDate: values.dueDate ?? null,
            category: values.category,
            needsReply: values.needsReply ?? false,
          }),
        );
      }
    } catch (err) {
      console.error("notify failed", (err as Error)?.name);
    }
  }
  return status;
}

export type RankHook = (parsed: ParsedThread) => Promise<void>;

/** A hook for the sync jobs. Ranking failures are logged and retried by the tick; they never fail a sync. */
export function rankHook(db: Db, accountId: string, userEmail: string, ranker: Ranker | null, notify: Notifier | null = null): RankHook {
  return async (parsed) => {
    if (parsed.state !== "inbox") return;
    try {
      await rankThread(db, accountId, userEmail, parsed, ranker, notify);
    } catch (err) {
      console.error("ranking failed", (err as Error)?.name);
    }
  };
}

/** Finds inbox threads whose newest message has no annotation and ranks them (retries after failures). */
export async function rankPending(
  db: Db,
  account: { id: string },
  userEmail: string,
  /** null: Gmail is cooling this inbox down, so rank from Evok's stored copy only (D88). */
  gmail: GmailClient | null,
  ranker: Ranker | null,
  limit = 10,
  notify: Notifier | null = null,
): Promise<number> {
  if (!ranker) return 0;
  const userId = await userIdForAccount(db, account.id);
  if (!userId || (await overTokenCap(db, userId))) return 0;
  const pending = await db
    .select({ id: threads.id, gmailThreadId: threads.gmailThreadId })
    .from(threads)
    .leftJoin(annotations, eq(annotations.messageId, newestMessageId(threads.id)))
    .where(and(eq(threads.accountId, account.id), eq(threads.state, "inbox"), sql`${annotations.messageId} is null`))
    .orderBy(sql`${threads.lastMessageAt} desc`)
    .limit(limit);
  let ranked = 0;
  let next = 0;
  // A few at a time (D57): AI calls take seconds each, and the tick has under a minute.
  const worker = async () => {
    while (next < pending.length) {
      const { id, gmailThreadId } = pending[next++];
      let parsed: ParsedThread | null = null;
      if (gmail) {
        try {
          parsed = parseThread(await gmail.getThread(gmailThreadId));
          // A stale copy (a Done landed while it was read): not ranked now, nor notified about. If
          // it is still in the inbox and unranked, the next run ranks it (D128).
          if (parsed && !(await storeThread(db, account.id, parsed)).stored) continue;
        } catch (err) {
          // D88: Gmail is busy. Rank from the stored copy instead of leaving the card unranked.
          if (!(err instanceof GmailBudgetError || isGmailRateLimit(err))) throw err;
          gmail = null;
        }
      }
      if (!gmail && !parsed) parsed = await storedThread(db, id);
      if (!parsed) continue;
      const status = await rankThread(db, account.id, userEmail, parsed, ranker, notify);
      if (status === "ai" || status === "rules" || status === "invalid") ranked++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(RANK_CONCURRENCY, pending.length) }, worker));
  return ranked;
}

/**
 * D86: stores a message's tasks. Keyed by message and position, so ranking the same message again
 * updates them in place and keeps any the user already ticked; extra old ones not ticked go.
 */
export async function saveTasks(db: Db, accountId: string, messageId: string, list: RankTask[]): Promise<void> {
  for (const [position, t] of list.entries()) {
    const set = { titleEnc: encrypt(t.title), dueDate: t.dueDate, priority: t.priority };
    await db
      .insert(tasks)
      .values({ accountId, messageId, position, ...set })
      .onConflictDoUpdate({ target: [tasks.messageId, tasks.position], set });
  }
  await db.delete(tasks).where(and(eq(tasks.messageId, messageId), gte(tasks.position, list.length), isNull(tasks.doneAt)));
}

/**
 * D88: a thread rebuilt from Evok's own copy, so ranking does not need Gmail. Gmail's newsletter
 * headers (List-Unsubscribe and the like) are not stored, so those rules don't apply here; the
 * Promotions label and no-reply senders still do, and the AI places the rest.
 */
export async function storedThread(db: Db, threadId: string): Promise<ParsedThread | null> {
  const [t] = await db.select({ gmailThreadId: threads.gmailThreadId, subject: threads.subject, lastMessageAt: threads.lastMessageAt }).from(threads).where(eq(threads.id, threadId));
  if (!t) return null;
  const rows = await db.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(messages.sentAt);
  if (rows.length === 0) return null;
  const noBulk = { listUnsubscribe: false, listId: false, precedence: null, autoSubmitted: null };
  return {
    gmailThreadId: t.gmailThreadId,
    subject: t.subject,
    lastMessageAt: t.lastMessageAt,
    state: "inbox",
    historyId: null, // only used for ranking, never stored
    messages: rows.map((m) => ({
      gmailMessageId: m.gmailMessageId,
      from: m.from,
      to: m.to,
      cc: m.cc,
      subject: t.subject,
      sentAt: m.sentAt,
      bodyText: m.bodyTextEnc ? decrypt(m.bodyTextEnc) : null,
      bodyHtml: m.bodyHtmlEnc ? decrypt(m.bodyHtmlEnc) : null,
      labels: m.labels,
      isSentByUser: m.isSentByUser,
      bulkHeaders: noBulk,
    })),
  };
}
