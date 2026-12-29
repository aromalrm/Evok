import "server-only";
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db";
import { rateLimits, type Account } from "@/db/schema";

/**
 * D82: when Gmail rate-limits an account, the minute job leaves it alone for a while instead of
 * asking again every minute (which can keep Google's block going). Each refusal in a row doubles
 * the wait: 2, 4, 8, 16, then 30 minutes at most. A good sync clears it.
 *
 * Stored in rate_limits (no new table): bucket "gmail_cooldown:<account id>", window_start is
 * when the account may be tried again, count is how many refusals in a row.
 */
const PREFIX = "gmail_cooldown:";
const FIRST_MS = 2 * 60_000;
const MAX_MS = 30 * 60_000;

export const cooldownBucket = (accountId: string) => PREFIX + accountId;

export function cooldownMs(strikes: number): number {
  return Math.min(FIRST_MS * 2 ** Math.max(0, strikes - 1), MAX_MS);
}

/** Every cool-down row: account id → when it may be tried again (a row per refused account). */
export async function cooldowns(db: Db): Promise<Map<string, Date>> {
  const rows = await db.select({ bucket: rateLimits.bucket, until: rateLimits.windowStart }).from(rateLimits).where(like(rateLimits.bucket, `${PREFIX}%`));
  return new Map(rows.map((r) => [r.bucket.slice(PREFIX.length), new Date(r.until)]));
}

/** Ids of accounts still waiting at `now`. */
export function waiting(rows: Map<string, Date>, now: Date): string[] {
  return [...rows].filter(([, until]) => until.getTime() > now.getTime()).map(([id]) => id);
}

/** Records one more refusal in a row and returns how long the account now waits. */
export async function startCooldown(db: Db, account: Account, now: Date): Promise<number> {
  const bucket = cooldownBucket(account.id);
  const [prev] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.userId, account.userId), eq(rateLimits.bucket, bucket)));
  const strikes = (prev?.count ?? 0) + 1;
  const ms = cooldownMs(strikes);
  const until = new Date(now.getTime() + ms);
  await db
    .insert(rateLimits)
    .values({ userId: account.userId, bucket, windowStart: until, count: strikes })
    .onConflictDoUpdate({ target: [rateLimits.userId, rateLimits.bucket], set: { windowStart: until, count: strikes } });
  return ms;
}

/** A good sync: forget earlier refusals. */
export async function clearCooldown(db: Db, account: Account): Promise<void> {
  await db.delete(rateLimits).where(and(eq(rateLimits.userId, account.userId), eq(rateLimits.bucket, cooldownBucket(account.id))));
}
