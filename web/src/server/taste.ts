import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, users } from "@/db/schema";
import { decrypt, encrypt } from "./crypto";
import { HttpError } from "./http";
import { recordUsage, requireAiBudget } from "./limits";
import { openaiKey, respond } from "./openai";
import { DRAFT_MODEL } from "./drafts/ai";
import { buildTasteMessage, TASTE_PROMPT_VERSION, TASTE_SCHEMA, TASTE_SYSTEM } from "./prompts/taste-v1";
import { toPreview } from "./sanitize";
import type { Meter } from "./ranking/ai";

/**
 * D113 Taste: Evok reads the user's own sent emails once, asks the model for a few lines on how
 * they write (greeting, sign-off, length, tone, phrases; never facts), and stores them encrypted.
 * Drafts then follow those lines. The user can edit them, turn them off, relearn or reset.
 */
export const TASTE_SAMPLES = 50;
export const TASTE_MIN_SAMPLES = 3;
export const TASTE_MAX_LINES = 8;
export const TASTE_LINE_CHARS = 160;
const SAMPLE_CHARS = 1500;

export type Learner = {
  model: string;
  promptVersion: string;
  learn(samples: string[], meter?: Meter): Promise<string[] | null>;
};

/** The OpenAI learner, or null when OPENAI_API_KEY is not set. */
export function learnerFromEnv(f: typeof fetch = fetch): Learner | null {
  const key = openaiKey();
  if (!key) return null;
  return {
    model: DRAFT_MODEL,
    promptVersion: TASTE_PROMPT_VERSION,
    async learn(samples, meter) {
      const { text, usage } = await respond(
        key,
        { model: DRAFT_MODEL, instructions: TASTE_SYSTEM, input: buildTasteMessage(samples), schema: TASTE_SCHEMA, effort: "low", maxOutputTokens: 2048, timeoutMs: 45_000 },
        f,
      );
      await meter?.(usage);
      if (!text) return null;
      try {
        const lines = (JSON.parse(text) as { lines?: unknown }).lines;
        return Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string") : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Keeps short, plain style lines only. A line that looks like it carries a fact from the mail
 * (an address, a link, a long number) is dropped, whether it came from the model or the user.
 */
export function cleanLines(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== "string") continue;
    const line = r.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().replace(/^[-•*]\s*/, "");
    if (!line || line.length > TASTE_LINE_CHARS) continue;
    if (/@|https?:|www\.|\d{4,}/i.test(line)) continue;
    if (!out.includes(line)) out.push(line);
    if (out.length === TASTE_MAX_LINES) break;
  }
  return out;
}

function readLines(enc: string | null): string[] {
  if (!enc) return [];
  try {
    return cleanLines(JSON.parse(decrypt(enc)));
  } catch {
    return [];
  }
}

export type Taste = { enabled: boolean; lines: string[]; learnedAt: string | null };

export async function getTaste(db: Db, userId: string): Promise<Taste> {
  const [u] = await db
    .select({ enc: users.tasteProfileEnc, at: users.tasteLearnedAt, enabled: users.tasteEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u) throw new HttpError(401, "unauthenticated");
  return { enabled: u.enabled, lines: readLines(u.enc), learnedAt: u.at?.toISOString() ?? null };
}

/** The lines drafts should follow: none while Taste is off or not learned. */
export async function tasteForDrafts(db: Db, userId: string): Promise<string[]> {
  const t = await getTaste(db, userId);
  return t.enabled ? t.lines : [];
}

/**
 * Where the quoted email starts in an HTML reply: Gmail's quote block, a blockquote, Outlook's
 * reply header, Yahoo's quote. Everything from there on is the other person's words. Found with
 * plain substring search (linear), then cut at the tag that holds the marker.
 */
const QUOTE_MARKERS = ["gmail_quote", "gmail_attr", "yahoo_quoted", "divrplyfwdmsg", "appendonsend", "<blockquote"];

function beforeHtmlQuote(html: string): string {
  const lower = html.toLowerCase();
  let at = -1;
  for (const m of QUOTE_MARKERS) {
    const i = lower.indexOf(m);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return html;
  const tag = html.lastIndexOf("<", at);
  return html.slice(0, tag >= 0 ? tag : at);
}

/**
 * Where the quoted email starts in plain text, also when the text is one flattened line (HTML-only
 * mail and short copies): "On Mon, Jan 5, 2027, Ada <ada@x.com> wrote:" (Gmail, Apple, wrapped or
 * not), Outlook's "-----Original Message-----" and "From: … Sent:" headers, a line of underscores.
 * Every repeat is bounded and the text searched is capped (TEXT_SCAN), so a crafted email can't
 * make it slow.
 */
const QUOTE_TEXT = /(?:^|\s)On\s[^\n]{0,200}?(?:\n[^\n]{0,200}?)?\swrote:|-{2,10}\s{0,3}Original Message\s{0,3}-{2,10}|^_{10,80}\s{0,5}$|\bFrom:\s[^\n]{1,200}?\s(?:Sent|Date):\s/im;
/** The person's own words come first; this is far more than the 1500 characters kept. */
const TEXT_SCAN = 8000;
const HTML_SCAN = 200_000;

const beforeTextQuote = (body: string) => {
  const head = body.slice(0, TEXT_SCAN);
  const at = head.search(QUOTE_TEXT);
  return at >= 0 ? head.slice(0, at) : head;
};

/** Body text for the learner: the user's own words only (quoted replies and signatures' links dropped). */
export function ownWords(text: string, html: string): string {
  const body = text
    ? text.split(/\r?\n/).filter((l) => !l.trim().startsWith(">")).join("\n")
    : toPreview(null, html ? beforeHtmlQuote(html.slice(0, HTML_SCAN)) : null, SAMPLE_CHARS * 2);
  const own = beforeTextQuote(body).trim();
  return own.length > SAMPLE_CHARS ? `${own.slice(0, SAMPLE_CHARS)} […]` : own;
}

const dec = (enc: string | null) => {
  if (!enc) return "";
  try {
    return decrypt(enc);
  } catch {
    return "";
  }
};

/** Reads up to 50 of the user's newest sent emails, across all their accounts, and learns the profile. */
export async function learnTaste(db: Db, userId: string, learner: Learner | null, now = new Date()): Promise<Taste> {
  if (!learner) throw new HttpError(503, "taste_not_configured");
  const owned = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, userId));
  if (owned.length === 0) throw new HttpError(404, "account_not_found");
  const rows = await db
    .select({ text: messages.bodyTextEnc, html: messages.bodyHtmlEnc })
    .from(messages)
    .where(and(inArray(messages.accountId, owned.map((a) => a.id)), eq(messages.isSentByUser, true)))
    .orderBy(desc(messages.sentAt))
    .limit(TASTE_SAMPLES);
  const samples = rows.map((r) => ownWords(dec(r.text), dec(r.html))).filter((t) => t.length >= 2);
  if (samples.length < TASTE_MIN_SAMPLES) throw new HttpError(422, "not_enough_sent_mail");

  await requireAiBudget(db, userId, "draft", now);
  const raw = await learner.learn(samples, (usage) => recordUsage(db, userId, "draft", usage, now));
  const lines = cleanLines(raw);
  if (lines.length === 0) throw new HttpError(422, "taste_declined");
  await db.update(users).set({ tasteProfileEnc: encrypt(JSON.stringify(lines)), tasteLearnedAt: now }).where(eq(users.id, userId));
  return getTaste(db, userId);
}

/** Body: { lines?: string[] (the user's edits), enabled?: boolean }. */
export function parseTastePatch(body: unknown): { lines?: string[]; enabled?: boolean } {
  if (!body || typeof body !== "object") throw new HttpError(400, "invalid_body");
  const b = body as Record<string, unknown>;
  const out: { lines?: string[]; enabled?: boolean } = {};
  if ("lines" in b) {
    if (!Array.isArray(b.lines) || b.lines.length > 20 || b.lines.some((l) => typeof l !== "string" || l.length > 500)) throw new HttpError(400, "invalid_lines");
    out.lines = cleanLines(b.lines);
  }
  if ("enabled" in b) {
    if (typeof b.enabled !== "boolean") throw new HttpError(400, "invalid_enabled");
    out.enabled = b.enabled;
  }
  if (!("lines" in out) && !("enabled" in out)) throw new HttpError(400, "invalid_body");
  return out;
}

export async function updateTaste(db: Db, userId: string, patch: { lines?: string[]; enabled?: boolean }): Promise<Taste> {
  const set: Partial<typeof users.$inferInsert> = {};
  if (patch.enabled !== undefined) set.tasteEnabled = patch.enabled;
  // Editing every line away is the same as a reset.
  if (patch.lines !== undefined) set.tasteProfileEnc = patch.lines.length ? encrypt(JSON.stringify(patch.lines)) : null;
  if (patch.lines !== undefined && patch.lines.length === 0) set.tasteLearnedAt = null;
  await db.update(users).set(set).where(eq(users.id, userId));
  return getTaste(db, userId);
}

/** Forgets the profile. Taste stays on, so the next Learn is used straight away. */
export async function resetTaste(db: Db, userId: string): Promise<Taste> {
  await db.update(users).set({ tasteProfileEnc: null, tasteLearnedAt: null }).where(eq(users.id, userId));
  return getTaste(db, userId);
}
