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
/** A cool-down that ended this long ago is history: the next refusal starts again at 2 minutes. */
export const STALE_MS = 60 * 60_000;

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

/**
 * Records one more refusal in a row and returns how long the account now waits: our doubling
 * wait, or Gmail's own retry time when it gave one and that is later (D84), up to a day.
 */
export async function startCooldown(db: Db, account: Pick<Account, "id" | "userId">, now: Date, gmailRetryAt: Date | null = null): Promise<number> {
  const bucket = cooldownBucket(account.id);
  const [prev] = await db
    .select({ count: rateLimits.count, until: rateLimits.windowStart })
    .from(rateLimits)
    .where(and(eq(rateLimits.userId, account.userId), eq(rateLimits.bucket, bucket)));
  // Refusals only count "in a row" while they keep coming; old strikes from days ago don't.
  const fresh = prev && new Date(prev.until).getTime() > now.getTime() - STALE_MS;
  const strikes = (fresh ? prev.count : 0) + 1;
  const ms = Math.min(Math.max(cooldownMs(strikes), gmailRetryAt ? gmailRetryAt.getTime() - now.getTime() : 0), 86_400_000);
  const until = new Date(now.getTime() + ms);
  await db
    .insert(rateLimits)
    .values({ userId: account.userId, bucket, windowStart: until, count: strikes })
    .onConflictDoUpdate({ target: [rateLimits.userId, rateLimits.bucket], set: { windowStart: until, count: strikes } });
  return ms;
}

/**
 * D87: Gmail refused a call made for a screen (a swipe, opening mail, All Mail). Starts the
 * cool-down unless one is already running, so several refusals at once count as one.
 */
export async function noteRefusal(db: Db, account: Pick<Account, "id" | "userId">, now: Date, gmailRetryAt: Date | null): Promise<void> {
  const [row] = await db
    .select({ until: rateLimits.windowStart })
    .from(rateLimits)
    .where(and(eq(rateLimits.userId, account.userId), eq(rateLimits.bucket, cooldownBucket(account.id))));
  if (row && new Date(row.until).getTime() > now.getTime()) return;
  const ms = await startCooldown(db, account, now, gmailRetryAt);
  console.warn("gmail cooldown", JSON.stringify({ minutes: Math.round(ms / 60_000), from: "screen" }));
}

/** A good sync: forget earlier refusals. */
export async function clearCooldown(db: Db, account: Pick<Account, "id" | "userId">): Promise<void> {
  await db.delete(rateLimits).where(and(eq(rateLimits.userId, account.userId), eq(rateLimits.bucket, cooldownBucket(account.id))));
}

/**
 * D84: accounts Gmail has been refusing for about half an hour or more (5 refusals in a row,
 * 2+4+8+16 minutes of waiting, or one long wait Gmail asked for), for the app's notice.
 */
export async function longLimited(db: Db, list: Pick<Account, "id" | "userId">[], now = new Date()): Promise<Set<string>> {
  if (list.length === 0) return new Set();
  const rows = await db
    .select({ bucket: rateLimits.bucket, until: rateLimits.windowStart, strikes: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.userId, list[0].userId), like(rateLimits.bucket, `${PREFIX}%`)));
  const ids = new Set(list.map((a) => a.id));
  const out = new Set<string>();
  for (const r of rows) {
    const id = r.bucket.slice(PREFIX.length);
    const left = new Date(r.until).getTime() - now.getTime();
    if (ids.has(id) && left > 0 && (r.strikes >= 5 || left > 30 * 60_000)) out.add(id);
  }
  return out;
}
