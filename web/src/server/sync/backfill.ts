import "server-only";
import { GmailBudgetError } from "../google/budget";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads } from "@/db/schema";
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
      if (isRateLimit(err) || err instanceof GmailBudgetError) throw err;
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

/** How many of the newest inbox threads the first screen shows (D57). */
export const FIRST_SCREEN = 25;

/**
 * The first step after sign-in (D57): the newest inbox threads, headers and Gmail's preview only,
 * so the inbox can open within seconds. Threads already stored are skipped (they may hold full
 * bodies). The full 7-day import that follows fills in bodies and AI ranks; `onThread` (rules
 * only, no AI wait) gives newsletters and the like their score straight away.
 */
export async function firstScreen(
  db: Db,
  accountId: string,
  gmail: GmailClient,
  opts: { limit?: number; onThread?: (t: ParsedThread) => Promise<void> } = {},
): Promise<{ threadsSynced: number }> {
  const page = await gmail.listThreads({ q: BACKFILL_QUERY, maxResults: opts.limit ?? FIRST_SCREEN });
  const ids = (page.threads ?? []).map((t) => t.id);
  if (ids.length === 0) return { threadsSynced: 0 };
  const stored = await db
    .select({ id: threads.gmailThreadId })
    .from(threads)
    .where(and(eq(threads.accountId, accountId), inArray(threads.gmailThreadId, ids)));
  const known = new Set(stored.map((r) => r.id));
  const synced = await mapLimit(
    ids.filter((id) => !known.has(id)),
    IMPORT_CONCURRENCY,
    async (id) => {
      try {
        const parsed = parseThread(await gmail.getThreadHeaders(id), { snippetAsBody: true });
        if (!parsed) return 0;
        await upsertThread(db, accountId, parsed, { headersOnly: true });
        await opts.onThread?.(parsed);
        return 1;
      } catch (err) {
        // The full import that follows retries every thread, so one failure here costs nothing.
        if (err instanceof GoogleAuthExpiredError) throw err;
        console.error("first screen thread failed", (err as Error)?.name);
        return 0;
      }
    },
  );
  return { threadsSynced: synced.reduce<number>((x, y) => x + y, 0) };
}
