import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads, type Account } from "@/db/schema";
import { GoogleApiError } from "../google/fetch";
import type { GmailClient, GmailHistoryRecord } from "../google/gmail";
import { historyNumber, parseThread, type ParsedThread } from "./parse";
import { storeThread } from "./store";

export type SyncResult = {
  threadsUpdated: number;
  threadsDeleted: number;
  fullResync: boolean;
  historyId: string | null;
};

const MAX_PAGES = 10;
/**
 * D84: threads fetched per sync. After a long gap there can be thousands of changes; taking a
 * batch at a time catches up over a few minutes instead of tripping Gmail's limit again. The rest
 * follow on the next run. D122: label changes cost nothing now, so only new mail counts here; 30
 * threads (300 units) take 10 s at the background pace. The minute job asks for fewer when it has
 * less time left.
 */
export const MAX_THREADS_PER_SYNC = 30;

/**
 * Runs `fn` over the items, `limit` at a time. The first failure stops every worker: after Gmail
 * refuses one call, sending the rest only keeps Google's block going (and each is refused too).
 */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!failed && i < items.length) {
        try {
          await fn(items[i++]);
        } catch (err) {
          failed = true;
          throw err;
        }
      }
    }),
  );
}

/**
 * D122: what a run of history records asks of Evok. Most records are label changes (read,
 * archived, labelled) and draft autosaves; Gmail's history already says exactly what changed, so
 * those are applied to the stored copy with no Gmail call. A thread is fetched (10 units) only
 * for a new message, a deleted one Evok holds, a message Evok lacks in a thread it holds, one
 * coming back to the inbox, or a change the record doesn't spell out.
 */
/** `after`: the message's labels once changed, when Gmail sent them; else the changes alone. */
/**
 * A message's label edits, one per history record, in order. D128: each is applied or skipped on
 * its own, by its record's id against the thread's version (a newer Done or fetch wins).
 */
type LabelEdit = { record: number; add: string[]; remove: string[]; after: string[] | null };
type LabelChange = { threadId: string; edits: LabelEdit[] };
type HistoryRef = { message?: { id: string; threadId: string; labelIds?: string[] }; labelIds?: string[] };
type Known = { messages: Map<string, { id: string; threadId: string; labels: string[] }>; threads: Set<string> };

const isDraft = (m: { labelIds?: string[] } | undefined) => !!m?.labelIds?.includes("DRAFT");

/** Stored messages and threads of this account among a history page's ids. */
async function lookUp(db: Db, accountId: string, page: GmailHistoryRecord[], known: Known): Promise<void> {
  const msgIds = new Set<string>();
  const threadIds = new Set<string>();
  for (const r of page) {
    for (const list of [r.messagesAdded, r.messagesDeleted, r.labelsAdded, r.labelsRemoved]) {
      for (const ref of list ?? []) {
        if (!ref.message) continue;
        if (!known.messages.has(ref.message.id)) msgIds.add(ref.message.id);
        threadIds.add(ref.message.threadId);
      }
    }
  }
  const ids = [...msgIds];
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db
      .select({ gmailId: messages.gmailMessageId, id: messages.id, threadId: messages.threadId, labels: messages.labels })
      .from(messages)
      .where(and(eq(messages.accountId, accountId), inArray(messages.gmailMessageId, ids.slice(i, i + 500))));
    for (const r of rows) known.messages.set(r.gmailId, { id: r.id, threadId: r.threadId, labels: r.labels ?? [] });
  }
  const tids = [...threadIds].filter((t) => !known.threads.has(t));
  for (let i = 0; i < tids.length; i += 500) {
    const rows = await db
      .select({ g: threads.gmailThreadId })
      .from(threads)
      .where(and(eq(threads.accountId, accountId), inArray(threads.gmailThreadId, tids.slice(i, i + 500))));
    for (const r of rows) known.threads.add(r.g);
  }
}

/**
 * Reads one record: the threads it needs fetched (returned), and label changes to stored messages
 * (recorded in `changes`, applied only if the record is taken).
 */
function readRecord(record: GmailHistoryRecord, known: Known, changes: Map<string, LabelChange>): { fetch: Set<string>; apply: () => void } {
  const fetch = new Set<string>();
  const edits: (() => void)[] = [];
  const { messagesAdded, messagesDeleted, labelsAdded, labelsRemoved } = record;
  if (!messagesAdded && !messagesDeleted && !labelsAdded && !labelsRemoved) {
    // A record of a kind Evok doesn't read: fetch its threads, as before.
    for (const m of record.messages ?? []) fetch.add(m.threadId);
    return { fetch, apply: () => {} };
  }
  for (const { message: m } of messagesAdded ?? []) {
    if (!m) continue;
    edits.push(() => changes.delete(m.id));
    // A draft saved in Gmail: Evok never shows drafts, so there is nothing to fetch.
    if (!isDraft(m)) fetch.add(m.threadId);
  }
  for (const { message: m } of messagesDeleted ?? []) {
    if (!m) continue;
    edits.push(() => changes.delete(m.id));
    // The fetch brings the thread as it is now; the stored copy drops the deleted message.
    if (known.messages.has(m.id)) fetch.add(m.threadId);
  }
  const relabel = (ref: HistoryRef, added: boolean) => {
    const m = ref.message;
    if (!m || isDraft(m)) return;
    const stored = known.messages.get(m.id);
    const spelled = !!m.labelIds || !!ref.labelIds?.length;
    const intoInbox = added ? !!ref.labelIds?.includes("INBOX") : false;
    if (!stored) {
      // Mail Evok lacks: in a thread it holds (a reply sent from Gmail), or back in the inbox.
      if (known.threads.has(m.threadId) || intoInbox || m.labelIds?.includes("INBOX") || !spelled) fetch.add(m.threadId);
      return;
    }
    if (!spelled) return void fetch.add(m.threadId);
    edits.push(() => {
      let c = changes.get(m.id);
      if (!c) changes.set(m.id, (c = { threadId: m.threadId, edits: [] }));
      const list = ref.labelIds ?? [];
      c.edits.push({ record: historyNumber(record.id) ?? 0, add: added ? list : [], remove: added ? [] : list, after: m.labelIds ? [...m.labelIds] : null });
    });
  };
  for (const ref of labelsAdded ?? []) relabel(ref, true);
  for (const ref of labelsRemoved ?? []) relabel(ref, false);
  return { fetch, apply: () => edits.forEach((e) => e()) };
}

/** Moves history_id forward only: concurrent syncs can never move it back. */
async function advanceHistoryId(db: Db, accountId: string, historyId: string) {
  await db
    .update(accounts)
    .set({ historyId })
    .where(
      and(
        eq(accounts.id, accountId),
        or(isNull(accounts.historyId), sql`${accounts.historyId}::numeric < ${historyId}::numeric`),
      ),
    );
}

/**
 * Applies label changes to stored messages and updates their threads' state by the same rule as a
 * full fetch (parse.ts: in the inbox when any message has INBOX; a snoozed thread stays "later").
 * D128: an edit from a record Evok already holds a newer version of (a Done made in Evok, or a
 * later fetch) is skipped, each on its own, and each thread's version moves up to the newest
 * record applied. Rows are locked in id order, so two syncs at once can't deadlock.
 */
async function applyLabels(db: Db, changes: { id: string; threadId: string; labels: string[]; edits: LabelEdit[] }[]): Promise<number> {
  if (changes.length === 0) return 0;
  const touched = [...new Set(changes.map((c) => c.threadId))].sort();
  let changed = 0;
  await db.transaction(async (tx) => {
    const held = new Map<string, number | null>();
    for (let i = 0; i < touched.length; i += 500) {
      const rows = await tx
        .select({ id: threads.id, version: threads.gmailHistoryId })
        .from(threads)
        .where(inArray(threads.id, touched.slice(i, i + 500)))
        .orderBy(threads.id)
        .for("update");
      for (const r of rows) held.set(r.id, r.version);
    }
    const newest = new Map<string, number>();
    const relabelled = new Set<string>();
    for (const c of changes) {
      const v = held.get(c.threadId) ?? null;
      let labels = c.labels;
      for (const e of c.edits) {
        if (v !== null && e.record > 0 && e.record <= v) continue;
        labels = e.after ?? [...new Set([...labels.filter((l) => !e.remove.includes(l)), ...e.add])];
        if (e.record > (newest.get(c.threadId) ?? 0)) newest.set(c.threadId, e.record);
      }
      if (labels.length === c.labels.length && labels.every((l) => c.labels.includes(l))) continue;
      await tx.update(messages).set({ labels }).where(eq(messages.id, c.id));
      relabelled.add(c.threadId);
    }
    for (const [id, record] of newest) {
      await tx.update(threads).set({ gmailHistoryId: sql`greatest(${threads.gmailHistoryId}, ${record})` }).where(eq(threads.id, id));
    }
    const moved = [...relabelled].sort();
    changed = moved.length;
    for (let i = 0; i < moved.length; i += 500) {
      await tx
        .update(threads)
        .set({
          state: sql`case
            when exists (select 1 from ${messages} m where m.thread_id = ${threads.id} and 'INBOX' = any(m.labels)) then 'inbox'::thread_state
            when ${threads.state} = 'later' then 'later'::thread_state
            else 'done'::thread_state end`,
        })
        .where(inArray(threads.id, moved.slice(i, i + 500)));
    }
  });
  return changed;
}

/**
 * Applies Gmail changes since the account's saved historyId (PRD sync step 2), then advances it.
 * Safe to run twice on the same event: thread upserts are idempotent. `maxThreads` caps the
 * threads fetched this run (the minute job shrinks it when little time is left); the history
 * position stops at the last record fully handled, so the rest follow next run.
 */
export async function syncAccount(
  db: Db,
  account: Pick<Account, "id" | "historyId">,
  gmail: GmailClient,
  opts: { concurrency?: number; maxThreads?: number; onThread?: (t: ParsedThread) => Promise<void> } = {},
): Promise<SyncResult> {
  if (!account.historyId) {
    const profile = await gmail.getProfile();
    await advanceHistoryId(db, account.id, profile.historyId);
    return { threadsUpdated: 0, threadsDeleted: 0, fullResync: false, historyId: profile.historyId };
  }

  const maxThreads = Math.max(1, opts.maxThreads ?? MAX_THREADS_PER_SYNC);
  const fetch = new Set<string>();
  const changes = new Map<string, LabelChange>();
  const known: Known = { messages: new Map(), threads: new Set() };
  let pageToken: string | undefined;
  let newHistoryId = account.historyId;
  let lastRecordId: string | null = null;
  let complete = false;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await gmail.listHistory(account.historyId, pageToken);
      await lookUp(db, account.id, res.history ?? [], known);
      let full = false;
      for (const record of res.history ?? []) {
        const r = readRecord(record, known, changes);
        const more = [...r.fetch].filter((t) => !fetch.has(t));
        if (fetch.size + more.length > maxThreads && lastRecordId !== null) {
          full = true;
          break;
        }
        more.forEach((t) => fetch.add(t));
        r.apply();
        lastRecordId = record.id;
      }
      if (full) break;
      newHistoryId = res.historyId;
      pageToken = res.nextPageToken;
      if (!pageToken) {
        complete = true;
        break;
      }
    }
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 404) return fullResync(db, account.id, gmail);
    throw err;
  }

  const relabel: { id: string; threadId: string; labels: string[]; edits: LabelEdit[] }[] = [];
  for (const [id, c] of changes) {
    if (fetch.has(c.threadId)) continue; // the fetch brings every label of that thread
    const m = known.messages.get(id);
    if (!m) continue;
    relabel.push({ id: m.id, threadId: m.threadId, labels: m.labels, edits: c.edits }); // stored labels; edits applied in order
  }
  let updated = await applyLabels(db, relabel);
  let deleted = 0;
  await mapLimit([...fetch], opts.concurrency ?? 5, async (gmailThreadId) => {
    try {
      const parsed = parseThread(await gmail.getThread(gmailThreadId));
      if (parsed) {
        // A stale copy (a Done landed while it was read) is neither stored nor ranked (D128).
        if ((await storeThread(db, account.id, parsed)).stored) await opts.onThread?.(parsed);
        updated++;
        return;
      }
    } catch (err) {
      if (!(err instanceof GoogleApiError && err.status === 404)) throw err;
    }
    // Deleted in Gmail (or only drafts remain): drop our copy.
    const gone = await db
      .delete(threads)
      .where(and(eq(threads.accountId, account.id), eq(threads.gmailThreadId, gmailThreadId)))
      .returning({ id: threads.id });
    deleted += gone.length;
  });

  // If we stopped early, resume from the last record we handled rather than skipping ahead.
  const next = complete ? newHistoryId : (lastRecordId ?? account.historyId);
  await advanceHistoryId(db, account.id, next);
  return { threadsUpdated: updated, threadsDeleted: deleted, fullResync: false, historyId: next };
}

/** historyId too old (PRD sync step 4): restart from now and re-run the import (7 days, then 8-30 in the background). */
async function fullResync(db: Db, accountId: string, gmail: GmailClient): Promise<SyncResult> {
  const profile = await gmail.getProfile();
  await db
    .update(accounts)
    .set({ historyId: profile.historyId, backfillCompletedAt: null, deepBackfillCursor: null, deepBackfillCompletedAt: null })
    .where(eq(accounts.id, accountId));
  return { threadsUpdated: 0, threadsDeleted: 0, fullResync: true, historyId: profile.historyId };
}
