import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { aiUsage, rateLimits } from "@/db/schema";
import { HttpError } from "./http";

// --- Rate limits -------------------------------------------------------------------

/** Requests allowed per user per window. Generous for a person, tight for a runaway script. */
export const RATE_LIMITS = {
  actions: { limit: 300, windowSeconds: 60 },
  bulk: { limit: 10, windowSeconds: 60 },
  backfill: { limit: 60, windowSeconds: 60 },
  rank_correction: { limit: 60, windowSeconds: 60 },
  drafts: { limit: 10, windowSeconds: 60 },
  send: { limit: 10, windowSeconds: 60 },
  transcribe: { limit: 20, windowSeconds: 60 },
  account: { limit: 5, windowSeconds: 60 },
  search: { limit: 10, windowSeconds: 60 },
  push: { limit: 20, windowSeconds: 60 },
  unsubscribe: { limit: 60, windowSeconds: 60 },
  logo: { limit: 300, windowSeconds: 60 },
  // D70: pictures in emails (a newsletter can carry dozens) and attachments.
  img: { limit: 900, windowSeconds: 60 },
  attachment: { limit: 120, windowSeconds: 60 },
  avatar: { limit: 10, windowSeconds: 60 },
  mailbox: { limit: 60, windowSeconds: 60 },
  contacts: { limit: 30, windowSeconds: 60 },
  // D113 Taste: reading, editing and switching; learning calls the model, so only a few a day.
  taste: { limit: 30, windowSeconds: 60 },
  taste_learn: { limit: 5, windowSeconds: 86_400 },
  // D120: reading and answering calendar invites (one Calendar call or two each).
  invite: { limit: 60, windowSeconds: 60 },
} as const;

export type RateBucket = keyof typeof RATE_LIMITS;

/** Counts one request; throws 429 rate_limited (with Retry-After) once the window is full. */
export async function rateLimit(db: Db, userId: string, bucket: RateBucket, now = new Date()): Promise<void> {
  const { limit, windowSeconds } = RATE_LIMITS[bucket];
  const cutoff = new Date(now.getTime() - windowSeconds * 1000);
  // One atomic upsert: a stale window restarts at 1, otherwise the count goes up.
  let row: { count: number; windowStart: Date };
  try {
    [row] = await upsertCounter(db, userId, bucket, now, cutoff);
  } catch (err) {
    // A session that outlived its user (account deleted): the foreign key rejects the row.
    if (isForeignKeyViolation(err)) throw new HttpError(401, "unauthenticated");
    throw err;
  }
  if (row.count > limit) {
    const resetAt = new Date(row.windowStart).getTime() + windowSeconds * 1000;
    throw new HttpError(429, "rate_limited", Math.max(1, Math.ceil((resetAt - now.getTime()) / 1000)));
  }
}

function isForeignKeyViolation(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown } | undefined, i = 0; e && i < 3; e = e.cause as typeof e, i++) {
    if (e.code === "23503") return true;
  }
  return false;
}

function upsertCounter(db: Db, userId: string, bucket: string, now: Date, cutoff: Date) {
  return db
    .insert(rateLimits)
    .values({ userId, bucket, windowStart: now, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.userId, rateLimits.bucket],
      set: {
        count: sql`case when ${rateLimits.windowStart} <= ${cutoff.toISOString()}::timestamptz then 1 else ${rateLimits.count} + 1 end`,
        windowStart: sql`case when ${rateLimits.windowStart} <= ${cutoff.toISOString()}::timestamptz then ${now.toISOString()}::timestamptz else ${rateLimits.windowStart} end`,
      },
    })
    .returning({ count: rateLimits.count, windowStart: rateLimits.windowStart });
}

// --- Daily AI cap --------------------------------------------------------------------

export type AiKind = "rank" | "draft" | "search" | "transcribe" | "embed";
export type Usage = { inputTokens?: number; outputTokens?: number; audioSeconds?: number };

/** Defaults: about 250 ranked emails plus 30 drafts a day, and 30 minutes of speech. */
export const DEFAULT_TOKEN_CAP = 1_000_000;
export const DEFAULT_AUDIO_CAP_SECONDS = 1800;

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 && process.env[name] !== "" && process.env[name] !== undefined ? Math.floor(n) : fallback;
}

export const tokenCap = () => envInt("AI_DAILY_TOKEN_CAP", DEFAULT_TOKEN_CAP);
export const audioCap = () => envInt("AI_DAILY_AUDIO_SECONDS", DEFAULT_AUDIO_CAP_SECONDS);

export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

/** Seconds until the cap resets at UTC midnight. */
export function secondsUntilReset(now = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export async function recordUsage(db: Db, userId: string, kind: AiKind, usage: Usage, now = new Date()): Promise<void> {
  const inputTokens = Math.max(0, Math.round(usage.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.round(usage.outputTokens ?? 0));
  const audioSeconds = Math.max(0, Math.ceil(usage.audioSeconds ?? 0));
  await db
    .insert(aiUsage)
    .values({ userId, day: utcDay(now), kind, calls: 1, inputTokens, outputTokens, audioSeconds })
    .onConflictDoUpdate({
      target: [aiUsage.userId, aiUsage.day, aiUsage.kind],
      set: {
        calls: sql`${aiUsage.calls} + 1`,
        inputTokens: sql`${aiUsage.inputTokens} + ${inputTokens}`,
        outputTokens: sql`${aiUsage.outputTokens} + ${outputTokens}`,
        audioSeconds: sql`${aiUsage.audioSeconds} + ${audioSeconds}`,
      },
    });
}

export async function usageToday(db: Db, userId: string, now = new Date()) {
  const [row] = await db
    .select({
      // Embedding tokens are logged but cost a small fraction of model tokens, so the cap leaves them out.
      tokens: sql<number>`coalesce(sum(${aiUsage.inputTokens} + ${aiUsage.outputTokens}) filter (where ${aiUsage.kind} <> 'embed'), 0)::int`,
      audioSeconds: sql<number>`coalesce(sum(${aiUsage.audioSeconds}), 0)::int`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), eq(aiUsage.day, utcDay(now))));
  return { tokens: Number(row?.tokens ?? 0), audioSeconds: Number(row?.audioSeconds ?? 0) };
}

/** True when the user has spent today's token budget (ranking then waits; drafts get 429). */
export async function overTokenCap(db: Db, userId: string, now = new Date()): Promise<boolean> {
  return (await usageToday(db, userId, now)).tokens >= tokenCap();
}

/** Throws 429 ai_cap_reached when today's budget for `kind` is spent. */
export async function requireAiBudget(db: Db, userId: string, kind: "draft" | "search" | "transcribe", now = new Date()) {
  const used = await usageToday(db, userId, now);
  const over = kind === "transcribe" ? used.audioSeconds >= audioCap() : used.tokens >= tokenCap();
  if (over) throw new HttpError(429, "ai_cap_reached", secondsUntilReset(now));
}
