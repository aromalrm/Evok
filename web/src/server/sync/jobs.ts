import "server-only";
import { eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, type Account } from "@/db/schema";
import { GMAIL_COST, GmailBudgetError } from "../google/budget";
import { BACKGROUND_UNITS_PER_SECOND } from "../google/pace";
import { GoogleApiError } from "../google/fetch";
import { GoogleAuthExpiredError } from "../google/oauth";
import { errorRef } from "../http";
import type { GmailClient } from "../google/gmail";
import type { Ranker } from "../ranking/ai";
import type { Notifier } from "../notify";
import { rankHook, rankPending } from "../ranking/rank";
import { deepBackfillStep, isRateLimit } from "./backfill";
import { clearCooldown, cooldowns, startCooldown, waiting } from "./cooldown";
import type { Embedder } from "../search/embed";
import { indexPending } from "../search/indexer";
import { MAX_THREADS_PER_SYNC, syncAccount } from "./incremental";
import { retryRefusedActions } from "./retry-actions";
import { restoreDueSnoozes } from "./snooze";
import { pubsubTopic, renewWatches } from "./watch";

type GmailFor = (a: Account) => GmailClient;

/**
 * How long the tick may start new account work (the route has 60 s), and how many accounts run
 * at once. Each inbox with new mail spends about 2 s, mostly waiting for the AI ranking, so 5 at
 * a time kept up with only ~120 busy inboxes a minute; 60 keep up with 1000 (docs/LOAD-TEST.md).
 * Gmail's limits are per user, so more inboxes at once costs no single user more quota (D74).
 */
export type TickBudget = { ms: number; concurrency: number };
export const TICK_BUDGET: TickBudget = { ms: 40_000, concurrency: 60 };

/** Handles one Gmail push notification: find the account by address and sync it. */
export async function handlePush(db: Db, emailAddress: string, gmailFor: GmailFor, ranker: Ranker | null = null, notify: Notifier | null = null) {
  const [row] = await db.select({ account: accounts }).from(accounts).where(eq(accounts.email, emailAddress)).limit(1);
  if (!row) return { synced: false as const };
  // D84: Gmail is rate-limiting this inbox; the minute job picks the change up after the wait.
  const until = (await cooldowns(db)).get(row.account.id);
  if (until && until.getTime() > Date.now()) return { synced: false as const, cooling: true as const };
  const onThread = rankHook(db, row.account.id, row.account.email, ranker, notify);
  return { synced: true as const, result: await syncAccount(db, row.account, gmailFor(row.account), { onThread }) };
}

/**
 * The every-minute job: restore due snoozes, renew expiring watches, and poll history for every
 * imported account (the fallback when no Pub/Sub event arrives; PRD sync step 4).
 */
export async function runTick(
  db: Db,
  gmailFor: GmailFor,
  now = new Date(),
  ranker: Ranker | null = null,
  extra: { notify?: Notifier | null; embedder?: Embedder | null } = {},
  budget: TickBudget = TICK_BUDGET,
) {
  // The time budget starts now: snooze restores and retried swipes count against it too (D128).
  const started = Date.now();
  // D82/D83: accounts Gmail rate-limited recently get no Gmail calls from this run at all.
  const cooling = await cooldowns(db);
  const resting = waiting(cooling, now);
  const snoozes = await restoreDueSnoozes(db, gmailFor, now, 50, resting);
  // D128: swipes Gmail refused earlier are carried out here, phone or no phone.
  // At most 8 s of the minute, so the syncs keep their share of the time limit.
  const retried = await retryRefusedActions(db, gmailFor, now, { skipAccounts: resting, deadline: Date.now() + 8_000 });

  const topic = pubsubTopic();
  const watches = topic ? await renewWatches(db, gmailFor, topic, new Date(now.getTime() + 24 * 3_600_000), resting) : null;

  let synced = 0;
  let failed = 0;
  let needsReauth = 0;
  let ranked = 0;
  let indexed = 0;
  let imported = 0;
  const list = await db.select().from(accounts).where(isNotNull(accounts.backfillCompletedAt)).orderBy(accounts.createdAt);

  // Each account is synced, ranked and indexed on its own, a few at a time, so one slow inbox
  // cannot hold up the rest. The start point rotates every minute and new work stops near the
  // time limit, so when there are too many accounts for one run, a different one waits each time.
  const order = rotate(list, Math.floor(now.getTime() / 60_000));
  const deadline = started + budget.ms;
  // D122: Gmail work for an account must end before the function's 60 s limit (the route's
  // maxDuration), or the run is cut off before the history position is saved and its quota is
  // wasted. Batches shrink to the time left at the background pace, with room for ranking.
  const hardEnd = deadline + 12_000;
  const threadsThatFit = () =>
    Math.max(1, Math.min(MAX_THREADS_PER_SYNC, Math.floor((((hardEnd - Date.now()) / 1000 - 8) * BACKGROUND_UNITS_PER_SECOND) / GMAIL_COST.getThread)));
  let skipped = 0;
  let cooled = 0;
  let paced = 0;
  let next = 0;
  const worker = async () => {
    while (next < order.length) {
      const account = order[next++];
      if (Date.now() > deadline) {
        skipped++;
        continue;
      }
      // D82: Gmail rate-limited this account recently; leave it alone until the wait is over.
      const until = cooling.get(account.id);
      if (until && until.getTime() > now.getTime()) {
        cooled++;
        // D88: mail Evok already has still gets ranked and indexed, with no Gmail call.
        try {
          ranked += await rankPending(db, account, account.email, null, ranker, 20, extra.notify ?? null);
        } catch (err) {
          console.error("ranking paused", errorRef(err));
        }
        try {
          indexed += (await indexPending(db, account, extra.embedder ?? null)).indexed;
        } catch (err) {
          console.error("indexing failed", errorRef(err));
        }
        continue;
      }
      try {
        const gmail = gmailFor(account);
        await syncAccount(db, account, gmail, { maxThreads: threadsThatFit(), onThread: rankHook(db, account.id, account.email, ranker, extra.notify ?? null) });
        // Retry threads whose ranking failed earlier (or arrived before the key was set). An AI
        // failure (a bad key, an outage) pauses ranking only: the sync and the import go on.
        try {
          // Late in the run, rank from the stored copy: no Gmail call that could outlast it.
          const late = hardEnd - Date.now() < 15_000;
          ranked += await rankPending(db, account, account.email, late ? null : gmail, ranker, 20, extra.notify ?? null);
        } catch (err) {
          if (err instanceof GoogleAuthExpiredError || err instanceof GmailBudgetError || isRateLimit(err)) throw err;
          console.error("ranking paused", errorRef(err));
        }
        // Background import of days 8-30, one page a minute, after the quick 7-day import (D56).
        if (!account.deepBackfillCompletedAt && Date.now() < deadline) {
          imported += (await deepBackfillStep(db, account, gmail, { pageSize: 20 })).threadsSynced;
        }
        synced++;
        if (until) await clearCooldown(db, account).catch(() => {});
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) {
          needsReauth++;
          // No Gmail call can run until the person signs in again, so old refusals mean nothing.
          if (until) await clearCooldown(db, account).catch(() => {});
          console.warn("gmail reauth needed");
        }
        // D84: Evok's own allowance for this inbox is used for this minute; carry on next minute.
        else if (err instanceof GmailBudgetError) paced++;
        else if (isRateLimit(err)) {
          cooled++;
          const retryAt = err instanceof GoogleApiError ? err.retryAt : null;
          const ms = await startCooldown(db, account, now, retryAt).catch(() => 0);
          // D88: Gmail's own retry time (a time, no personal data), to see how long Google wants.
          console.warn("gmail cooldown", JSON.stringify({ minutes: Math.round(ms / 60_000), gmailRetryAt: retryAt?.toISOString() ?? null, ref: errorRef(err), google: err instanceof GoogleApiError ? err.detail : "" }));
        } else {
          failed++;
          console.error("poll sync failed", errorRef(err));
        }
      }
      // Search index: embed messages not yet indexed (new mail, and the import after sign-in).
      try {
        indexed += (await indexPending(db, account, extra.embedder ?? null)).indexed;
      } catch (err) {
        console.error("indexing failed", errorRef(err));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(budget.concurrency, order.length) }, worker));
  if (failed > 0 || skipped > 0) console.error("evok_alert tick", JSON.stringify({ failed, skipped, accounts: order.length }));
  return { snoozes, retried, watches, accounts: { synced, failed, needsReauth, cooled, paced }, skipped, ranked, indexed, imported };
}

/** The list starting at position `by` (mod its length), wrapping round. */
export function rotate<T>(list: T[], by: number): T[] {
  if (list.length === 0) return list;
  const k = ((by % list.length) + list.length) % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}
