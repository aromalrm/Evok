import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { messages } from "@/db/schema";
import { decrypt, encrypt, encryptCompressed, isUncompressed } from "./crypto";
import { toPreview } from "./sanitize";

/**
 * How long Evok keeps its own copies (D75), so storage stops growing with every email:
 * - the full email (text and HTML) for 30 days: opening an email reads it fresh from Gmail
 *   (D70), so the copy is only the fallback when Gmail is slow or offline. After that a short
 *   text copy (SHORT_CHARS) stays, so the inbox card still shows a preview;
 * - the search entry (words and AI vectors) for 90 days: search reaches back 90 days.
 * Sender, subject, summary, ranking and labels are kept for as long as the thread is.
 */
export const BODY_DAYS = 30;
export const SEARCH_DAYS = 90;
export const SHORT_CHARS = 400;

const DAY = 86_400_000;
export const bodyCutoff = (now = new Date()) => new Date(now.getTime() - BODY_DAYS * DAY);
export const searchCutoff = (now = new Date()) => new Date(now.getTime() - SEARCH_DAYS * DAY);
export const keepsBody = (sentAt: Date, now = new Date()) => sentAt >= bodyCutoff(now);
export const keepsSearch = (sentAt: Date, now = new Date()) => sentAt >= searchCutoff(now);

/** The short text kept once the full copy goes; null when the email has no text. */
export function shortCopy(text: string | null, html: string | null): string | null {
  return toPreview(text, html, SHORT_CHARS) || null;
}

/**
 * A short copy is stored uncompressed ("v1."), and at most SHORT_CHARS characters of up to four
 * bytes each, so its stored form stays under this length. Anything longer, or compressed, or
 * with HTML, is a full copy.
 */
const SHORT_MAX_STORED = 2600;

/** D117: the same test in code: this stored body is only the short copy, not the whole email. */
export function isShortCopy(textEnc: string | null, htmlEnc: string | null): boolean {
  return !htmlEnc && !!textEnc && textEnc.startsWith("v1.") && textEnc.length <= SHORT_MAX_STORED;
}
const isFullCopy = sql`(${messages.bodyHtmlEnc} is not null or ${messages.bodyTextEnc} like 'v2.%' or length(${messages.bodyTextEnc}) > ${SHORT_MAX_STORED})`;

export type RetentionResult = { trimmed: number; search: number; vectors: number; recompressed: number; done: boolean };

const dec = (v: string | null) => {
  if (!v) return null;
  try {
    return decrypt(v);
  } catch {
    return null;
  }
};

/**
 * Daily clean-up: shortens full copies past 30 days, drops search entries past 90 days, and
 * rewrites recent bodies stored before compression (D75) in the smaller form. Works in batches
 * until done or out of time; what is left waits for the next run.
 */
export async function enforceRetention(db: Db, now = new Date(), budgetMs = 40_000, batch = 200): Promise<RetentionResult> {
  const deadline = Date.now() + budgetMs;
  const out: RetentionResult = { trimmed: 0, search: 0, vectors: 0, recompressed: 0, done: false };
  // Dates go into SQL as text: the production driver (postgres.js under Drizzle) rejects a Date
  // inside a raw sql`` template, though the test database (PGlite) accepts it.
  const body = sql`${bodyCutoff(now).toISOString()}::timestamptz`;
  const search = sql`${searchCutoff(now).toISOString()}::timestamptz`;
  const time = () => Date.now() < deadline;

  // 1. Search entries past 90 days (plain SQL, large batches). Old messages are also marked
  //    indexed, so the indexer never picks them up again.
  for (;;) {
    if (!time()) return out;
    const rows = await db.execute(sql`
      delete from embeddings where (message_id, chunk_index) in (
        select e.message_id, e.chunk_index from embeddings e join messages m on m.id = e.message_id
        where m.sent_at < ${search} limit ${batch * 5})
      returning 1`);
    const n = rowCount(rows);
    out.vectors += n;
    if (n < batch * 5) break;
  }
  for (;;) {
    if (!time()) return out;
    const rows = await db.execute(sql`
      update messages set search_tsv = null, indexed_at = coalesce(indexed_at, now())
      where id in (select id from messages where sent_at < ${search} and (search_tsv is not null or indexed_at is null) limit ${batch * 5})
      returning 1`);
    const n = rowCount(rows);
    out.search += n;
    if (n < batch * 5) break;
  }

  // 2. Full copies past 30 days become a short text copy (decrypting needs the app, not SQL).
  for (;;) {
    if (!time()) return out;
    const rows = await db
      .select({ id: messages.id, text: messages.bodyTextEnc, html: messages.bodyHtmlEnc })
      .from(messages)
      .where(and(sql`${messages.sentAt} < ${body}`, isFullCopy))
      .limit(batch);
    for (const r of rows) {
      const short = shortCopy(dec(r.text), dec(r.html));
      await db.update(messages).set({ bodyTextEnc: short ? encrypt(short) : null, bodyHtmlEnc: null }).where(eq(messages.id, r.id));
    }
    out.trimmed += rows.length;
    if (rows.length < batch) break;
  }

  // 3. Recent bodies from before compression.
  for (;;) {
    if (!time()) return out;
    const rows = await db
      .select({ id: messages.id, text: messages.bodyTextEnc, html: messages.bodyHtmlEnc })
      .from(messages)
      .where(and(sql`${messages.sentAt} >= ${body}`, sql`(${messages.bodyTextEnc} like 'v1.%' or ${messages.bodyHtmlEnc} like 'v1.%')`))
      .limit(batch);
    for (const r of rows) {
      // A value that cannot be read is dropped rather than retried forever; Gmail still has it.
      const redo = (v: string | null) => {
        if (!v || !isUncompressed(v)) return v;
        const plain = dec(v);
        return plain == null ? null : encryptCompressed(plain);
      };
      await db.update(messages).set({ bodyTextEnc: redo(r.text), bodyHtmlEnc: redo(r.html) }).where(eq(messages.id, r.id));
    }
    out.recompressed += rows.length;
    if (rows.length < batch) break;
  }

  out.done = true;
  return out;
}

function rowCount(r: unknown): number {
  if (Array.isArray(r)) return r.length;
  const o = r as { rows?: unknown[]; length?: number };
  return o.rows?.length ?? o.length ?? 0;
}
