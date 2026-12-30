import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { rateLimits } from "@/db/schema";
import { cooldownBucket } from "../sync/cooldown";

/**
 * D84: Evok's own Gmail allowance per inbox, so it stays well under Google's per-user limit
 * (6,000 quota units a minute on this project; 15,000 is Google's usual). Every Gmail call, from
 * any server or job, counts here first. Background work stops at BACKGROUND_UNITS so screens the
 * person is looking at always have room; nothing goes past SCREEN_UNITS.
 *
 * Stored in rate_limits (no new table): bucket "gmail_units:<account id>", a one-minute window.
 * D96: a fixed window lets the end of one minute and the start of the next fall inside one
 * rolling minute, so up to twice the allowance can reach Google in 60 s. The allowance is kept
 * under half of Google's limit for that reason (2 x 2,400 = 4,800 < 6,000).
 */
export const SCREEN_UNITS = 2400;
export const BACKGROUND_UNITS = 1800;
const WINDOW_MS = 60_000;

/** Gmail's quota cost of each call we make (developers.google.com/gmail/api/reference/quota). */
export const GMAIL_COST = {
  getProfile: 1,
  listThreads: 10,
  getThread: 10,
  getMessage: 5,
  getAttachment: 5,
  listHistory: 2,
  watch: 100,
  stop: 50,
  send: 100,
  modifyThread: 10,
  listLabels: 1,
  createLabel: 5,
} as const;

/** Our own allowance for this minute is used up; try again after `retryAfter` seconds. */
export class GmailBudgetError extends Error {
  constructor(public retryAfter: number) {
    super("gmail budget used for this minute");
    this.name = "GmailBudgetError";
  }
}

export type GmailBudget = (units: number) => Promise<void>;

export function gmailBudget(db: Db, userId: string, accountId: string, kind: "screen" | "background"): GmailBudget {
  const limit = kind === "background" ? BACKGROUND_UNITS : SCREEN_UNITS;
  const bucket = `gmail_units:${accountId}`;
  return async (units) => {
    const now = Date.now();
    // D87: while Gmail is cooling this inbox down, no call goes out for it, from any screen or
    // job. Swipes, opening mail and All Mail kept poking a blocked inbox, which kept the block on.
    let until: Date | null = null;
    try {
      const [c] = await db
        .select({ until: rateLimits.windowStart })
        .from(rateLimits)
        .where(and(eq(rateLimits.userId, userId), eq(rateLimits.bucket, cooldownBucket(accountId))));
      until = c ? new Date(c.until) : null;
    } catch (err) {
      console.warn("gmail cooldown check failed", (err as Error)?.name);
    }
    // Told in pieces of at most 30 minutes; a longer cool-down simply answers again.
    if (until && until.getTime() > now) throw new GmailBudgetError(Math.min(Math.ceil((until.getTime() - now) / 1000), 1800));
    const windowStart = new Date(Math.floor(now / WINDOW_MS) * WINDOW_MS);
    // One atomic upsert: a new minute starts again at these units, otherwise they add up.
    let row: { count: number } | undefined;
    try {
      [row] = await db
        .insert(rateLimits)
        .values({ userId, bucket, windowStart, count: units })
        .onConflictDoUpdate({
          target: [rateLimits.userId, rateLimits.bucket],
          set: {
            count: sql`case when ${rateLimits.windowStart} < ${windowStart.toISOString()}::timestamptz then ${units} else ${rateLimits.count} + ${units} end`,
            windowStart: sql`greatest(${rateLimits.windowStart}, ${windowStart.toISOString()}::timestamptz)`,
          },
        })
        .returning({ count: rateLimits.count });
    } catch (err) {
      // The count is a safety margin, not a gate: if the database can't be reached, Gmail's own
      // limit still applies, so let the call through rather than fail the person's screen.
      console.warn("gmail budget check failed", (err as Error)?.name);
      return;
    }
    if (row && row.count > limit) throw new GmailBudgetError(Math.max(1, Math.ceil((windowStart.getTime() + WINDOW_MS - now) / 1000)));
  };
}
