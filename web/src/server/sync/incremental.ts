import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads, type Account } from "@/db/schema";
import { GoogleApiError } from "../google/fetch";
import type { GmailClient, GmailHistoryRecord } from "../google/gmail";
import { parseThread, type ParsedThread } from "./parse";
import { upsertThread } from "./store";

export type SyncResult = {
  threadsUpdated: number;
  threadsDeleted: number;
  fullResync: boolean;
  historyId: string | null;
};

const MAX_PAGES = 10;
/**
 * D84: threads fetched per sync. After a long gap there can be thousands of changes; taking 100
 * at a time (1,000 Gmail units, well inside the inbox's allowance) catches up over a few minutes
 * instead of tripping Gmail's limit again. The rest follow on the next run.
 */
export const MAX_THREADS_PER_SYNC = 100;

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

function threadIdsIn(record: GmailHistoryRecord): string[] {
  const ids = (record.messages ?? []).map((m) => m.threadId);
  for (const list of [record.messagesAdded, record.messagesDeleted, record.labelsAdded, record.labelsRemoved]) {
    for (const ref of list ?? []) if (ref.message?.threadId) ids.push(ref.message.threadId);
  }
  return ids;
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
 * Applies Gmail changes since the account's saved historyId (PRD sync step 2), then advances it.
 * Safe to run twice on the same event: thread upserts are idempotent.
 */
export async function syncAccount(
  db: Db,
  account: Pick<Account, "id" | "historyId">,
  gmail: GmailClient,
  opts: { concurrency?: number; onThread?: (t: ParsedThread) => Promise<void> } = {},
): Promise<SyncResult> {
  if (!account.historyId) {
    const profile = await gmail.getProfile();
    await advanceHistoryId(db, account.id, profile.historyId);
    return { threadsUpdated: 0, threadsDeleted: 0, fullResync: false, historyId: profile.historyId };
  }

  const changed = new Set<string>();
  let pageToken: string | undefined;
  let newHistoryId = account.historyId;
  let lastRecordId: string | null = null;
  let complete = false;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await gmail.listHistory(account.historyId, pageToken);
      let full = false;
      for (const record of res.history ?? []) {
        if (changed.size >= MAX_THREADS_PER_SYNC) {
          full = true;
          break;
        }
        threadIdsIn(record).forEach((id) => changed.add(id));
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

  let updated = 0;
  let deleted = 0;
  await mapLimit([...changed], opts.concurrency ?? 5, async (gmailThreadId) => {
    try {
      const parsed = parseThread(await gmail.getThread(gmailThreadId));
      if (parsed) {
        await upsertThread(db, account.id, parsed);
        await opts.onThread?.(parsed);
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
