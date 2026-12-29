import "server-only";
import { and, asc, eq, lte, notInArray } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads, type Account } from "@/db/schema";
import { applyAction } from "../actions";
import type { GmailClient } from "../google/gmail";

/**
 * Brings snoozed threads back to the inbox when their time comes (PRD: "a scheduled job
 * restores it"). Each restore is an idempotent "undo" action keyed by thread and snooze time.
 */
export async function restoreDueSnoozes(
  db: Db,
  gmailFor: (a: Account) => GmailClient,
  now = new Date(),
  limit = 50,
  /** D83: accounts Gmail is rate-limiting; their snoozes wait for the next run after the cool-down. */
  skipAccounts: string[] = [],
): Promise<{ restored: number; failed: number }> {
  const due = await db
    .select({ threadId: threads.id, snoozeUntil: threads.snoozeUntil, userId: accounts.userId })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(
      and(eq(threads.state, "later"), lte(threads.snoozeUntil, now), skipAccounts.length ? notInArray(threads.accountId, skipAccounts) : undefined),
    )
    .orderBy(asc(threads.snoozeUntil))
    .limit(limit);

  let restored = 0;
  let failed = 0;
  for (const row of due) {
    try {
      await applyAction(
        db,
        row.userId,
        { clientActionId: `snooze_${row.threadId}_${row.snoozeUntil!.getTime()}`, threadId: row.threadId, type: "undo" },
        gmailFor,
        now,
      );
      restored++;
    } catch (err) {
      failed++;
      console.error("snooze restore failed", (err as Error)?.name);
    }
  }
  return { restored, failed };
}
