import "server-only";
import { eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { GoogleAuthExpiredError } from "../google/oauth";
import type { GmailClient } from "../google/gmail";
import type { Ranker } from "../ranking/ai";
import type { Notifier } from "../notify";
import { rankHook, rankPending } from "../ranking/rank";
import type { Embedder } from "../search/embed";
import { indexPending } from "../search/indexer";
import { syncAccount } from "./incremental";
import { restoreDueSnoozes } from "./snooze";
import { pubsubTopic, renewWatches } from "./watch";

type GmailFor = (a: Account) => GmailClient;

/** Handles one Gmail push notification: find the account by address and sync it. */
export async function handlePush(db: Db, emailAddress: string, gmailFor: GmailFor, ranker: Ranker | null = null, notify: Notifier | null = null) {
  const [row] = await db
    .select({ account: accounts })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(eq(users.email, emailAddress))
    .limit(1);
  if (!row) return { synced: false as const };
  const onThread = rankHook(db, row.account.id, emailAddress, ranker, notify);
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
) {
  const snoozes = await restoreDueSnoozes(db, gmailFor, now);

  const topic = pubsubTopic();
  const watches = topic ? await renewWatches(db, gmailFor, topic, new Date(now.getTime() + 24 * 3_600_000)) : null;

  let synced = 0;
  let failed = 0;
  let needsReauth = 0;
  let ranked = 0;
  let indexed = 0;
  const list = await db
    .select({ account: accounts, email: users.email })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(isNotNull(accounts.backfillCompletedAt));
  for (const { account, email } of list) {
    try {
      const gmail = gmailFor(account);
      await syncAccount(db, account, gmail, { onThread: rankHook(db, account.id, email, ranker, extra.notify ?? null) });
      // Retry threads whose ranking failed earlier (or arrived before the key was set).
      ranked += await rankPending(db, account, email, gmail, ranker, 10, extra.notify ?? null);
      synced++;
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) needsReauth++;
      else {
        failed++;
        console.error("poll sync failed", (err as Error)?.name);
      }
    }
  }
  // Search index: embed messages not yet indexed (new mail, and the 30-day import after sign-in).
  for (const { account } of list) {
    try {
      indexed += (await indexPending(db, account, extra.embedder ?? null)).indexed;
    } catch (err) {
      console.error("indexing failed", (err as Error)?.name);
    }
  }
  return { snoozes, watches, accounts: { synced, failed, needsReauth }, ranked, indexed };
}
