import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts } from "@/db/schema";
import type { GmailClient } from "../google/gmail";
import { parseThread, type ParsedThread } from "./parse";
import { upsertThread } from "./store";

export const BACKFILL_QUERY = "in:inbox newer_than:30d";

export type BackfillResult = { nextCursor: string | null; threadsSynced: number; done: boolean };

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
 * Imports one page of the last 30 days of inbox threads. The caller passes the returned
 * cursor back until `done`, so no single request runs past the function time limit.
 */
export async function backfillPage(
  db: Db,
  accountId: string,
  gmail: GmailClient,
  cursor: string | null,
  opts: { pageSize?: number; concurrency?: number; now?: Date; onThread?: (t: ParsedThread) => Promise<void> } = {},
): Promise<BackfillResult> {
  const page = await gmail.listThreads({
    q: BACKFILL_QUERY,
    pageToken: cursor ?? undefined,
    maxResults: opts.pageSize ?? 20,
  });
  const ids = (page.threads ?? []).map((t) => t.id);

  const synced = await mapLimit(ids, opts.concurrency ?? 5, async (id) => {
    const parsed = parseThread(await gmail.getThread(id));
    if (!parsed) return 0;
    await upsertThread(db, accountId, parsed);
    await opts.onThread?.(parsed);
    return 1;
  });

  const done = !page.nextPageToken;
  if (done) {
    await db
      .update(accounts)
      .set({ backfillCompletedAt: opts.now ?? new Date() })
      .where(eq(accounts.id, accountId));
  }
  return {
    nextCursor: page.nextPageToken ?? null,
    threadsSynced: synced.reduce<number>((a, b) => a + b, 0),
    done,
  };
}
