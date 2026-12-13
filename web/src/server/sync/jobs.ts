import "server-only";
import { eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { GoogleAuthExpiredError } from "../google/oauth";
import type { GmailClient } from "../google/gmail";
import { syncAccount } from "./incremental";
import { restoreDueSnoozes } from "./snooze";
import { pubsubTopic, renewWatches } from "./watch";

type GmailFor = (a: Account) => GmailClient;

/** Handles one Gmail push notification: find the account by address and sync it. */
export async function handlePush(db: Db, emailAddress: string, gmailFor: GmailFor) {
  const [row] = await db
    .select({ account: accounts })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(eq(users.email, emailAddress))
    .limit(1);
  if (!row) return { synced: false as const };
  return { synced: true as const, result: await syncAccount(db, row.account, gmailFor(row.account)) };
}

/**
 * The every-minute job: restore due snoozes, renew expiring watches, and poll history for every
 * imported account (the fallback when no Pub/Sub event arrives; PRD sync step 4).
 */
export async function runTick(db: Db, gmailFor: GmailFor, now = new Date()) {
  const snoozes = await restoreDueSnoozes(db, gmailFor, now);

  const topic = pubsubTopic();
  const watches = topic ? await renewWatches(db, gmailFor, topic, new Date(now.getTime() + 24 * 3_600_000)) : null;

  let synced = 0;
  let failed = 0;
  let needsReauth = 0;
  const list = await db.select().from(accounts).where(isNotNull(accounts.backfillCompletedAt));
  for (const account of list) {
    try {
      await syncAccount(db, account, gmailFor(account));
      synced++;
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) needsReauth++;
      else {
        failed++;
        console.error("poll sync failed", (err as Error)?.name);
      }
    }
  }
  return { snoozes, watches, accounts: { synced, failed, needsReauth } };
}
