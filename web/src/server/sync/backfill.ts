import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts } from "@/db/schema";
import type { GmailClient } from "../google/gmail";
import { GoogleAuthExpiredError } from "../google/oauth";
import { GoogleApiError, RATE_LIMIT_REASONS } from "../google/fetch";
import { parseThread, type ParsedThread } from "./parse";
import { upsertThread } from "./store";

/** Sign-in imports the last 7 days so the inbox opens fast; days 8-30 follow in the background (D56). */
export const BACKFILL_QUERY = "in:inbox newer_than:7d";
export const DEEP_BACKFILL_QUERY = "in:inbox newer_than:30d older_than:7d";

export type BackfillResult = { nextCursor: string | null; threadsSynced: number; done: boolean; failed: number };

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Threads fetched at once. A full thread costs 10 of Gmail's 250 quota units a second per user,
 * and 5 at a time ran past it (403 rateLimitExceeded).
 */
const IMPORT_CONCURRENCY = 3;

export function isRateLimit(err: unknown): boolean {
  return err instanceof GoogleApiError && (err.status === 429 || (err.status === 403 && RATE_LIMIT_REASONS.has(err.reason)));
}

type PageOpts = { pageSize?: number; concurrency?: number; onThread?: (t: ParsedThread) => Promise<void> };

/**
 * Imports the given threads. One thread that fails (a Gmail error, an odd message) is logged and
 * skipped so it cannot fail the whole page; an expired Google grant still stops everything.
 */
async function importThreads(db: Db, accountId: string, gmail: GmailClient, ids: string[], opts: PageOpts) {
  let failed = 0;
  const synced = await mapLimit(ids, opts.concurrency ?? IMPORT_CONCURRENCY, async (id) => {
    try {
      const parsed = parseThread(await gmail.getThread(id));
      if (!parsed) return 0;
      await upsertThread(db, accountId, parsed);
      await opts.onThread?.(parsed);
      return 1;
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) throw err;
      // Still rate-limited after retries: stop the page so it is retried, rather than skip mail.
      if (isRateLimit(err)) throw err;
      failed++;
      console.error("import thread failed", (err as Error)?.name);
      return 0;
    }
  });
  return { synced: synced.reduce<number>((x, y) => x + y, 0), failed };
}

/**
 * Imports one page of the last 7 days of inbox threads. The caller passes the returned cursor
 * back until `done`, so no single request runs past the function time limit.
 */
export async function backfillPage(
  db: Db,
  accountId: string,
  gmail: GmailClient,
  cursor: string | null,
  opts: PageOpts & { now?: Date } = {},
): Promise<BackfillResult> {
  const page = await gmail.listThreads({ q: BACKFILL_QUERY, pageToken: cursor ?? undefined, maxResults: opts.pageSize ?? 20 });
  const { synced, failed } = await importThreads(db, accountId, gmail, (page.threads ?? []).map((t) => t.id), opts);
  const done = !page.nextPageToken;
  if (done) {
    await db.update(accounts).set({ backfillCompletedAt: opts.now ?? new Date() }).where(eq(accounts.id, accountId));
  }
  return { nextCursor: page.nextPageToken ?? null, threadsSynced: synced, done, failed };
}

/**
 * One background step of the days 8-30 import, run by the every-minute tick after the quick import
 * (D56). Threads are stored unranked; the tick's rankPending ranks them a few at a time.
 */
export async function deepBackfillStep(
  db: Db,
  account: { id: string; deepBackfillCursor: string | null },
  gmail: GmailClient,
  opts: PageOpts & { now?: Date } = {},
): Promise<{ threadsSynced: number; done: boolean; failed: number }> {
  const page = await gmail.listThreads({
    q: DEEP_BACKFILL_QUERY,
    pageToken: account.deepBackfillCursor ?? undefined,
    maxResults: opts.pageSize ?? 20,
  });
  const { synced, failed } = await importThreads(db, account.id, gmail, (page.threads ?? []).map((t) => t.id), opts);
  const done = !page.nextPageToken;
  await db
    .update(accounts)
    .set(done ? { deepBackfillCursor: null, deepBackfillCompletedAt: opts.now ?? new Date() } : { deepBackfillCursor: page.nextPageToken! })
    .where(eq(accounts.id, account.id));
  return { threadsSynced: synced, done, failed };
}
