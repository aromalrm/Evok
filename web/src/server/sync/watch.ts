import "server-only";
import { and, eq, isNull, lt, notInArray, or } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, type Account } from "@/db/schema";
import type { GmailClient } from "../google/gmail";

/** Pub/Sub topic for Gmail push, e.g. projects/my-project/topics/gmail. Null disables push. */
export function pubsubTopic(): string | null {
  return process.env.GMAIL_PUBSUB_TOPIC || null;
}

/** Calls users.watch and stores when it expires (PRD sync steps 1 and 3). */
export async function startWatch(db: Db, account: Pick<Account, "id" | "historyId">, gmail: GmailClient, topic: string) {
  const res = await gmail.watch(topic);
  const set: Partial<Account> = { watchExpiresAt: new Date(Number(res.expiration)) };
  if (!account.historyId) set.historyId = res.historyId;
  await db.update(accounts).set(set).where(eq(accounts.id, account.id));
  return res;
}

/** Renews watches that are missing or expire before `before`. */
export async function renewWatches(
  db: Db,
  gmailFor: (a: Account) => GmailClient,
  topic: string,
  before: Date,
  /** D83: accounts Gmail is rate-limiting; their watch is renewed after the cool-down. */
  skipAccounts: string[] = [],
): Promise<{ renewed: number; failed: number }> {
  const due = await db
    .select()
    .from(accounts)
    .where(
      and(or(isNull(accounts.watchExpiresAt), lt(accounts.watchExpiresAt, before)), skipAccounts.length ? notInArray(accounts.id, skipAccounts) : undefined),
    );
  let renewed = 0;
  let failed = 0;
  for (const account of due) {
    try {
      await startWatch(db, account, gmailFor(account), topic);
      renewed++;
    } catch (err) {
      failed++;
      console.error("watch renewal failed", (err as Error)?.name);
    }
  }
  return { renewed, failed };
}

