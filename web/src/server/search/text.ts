import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { toPreview } from "../sanitize";

/** Text-search configuration: English stemming and stop words. */
export const TS_CONFIG = "english";
const MAX_INDEX_CHARS = 20_000;

/** The searchable text of a message: who, subject and the body without quoted lines. */
export function searchText(m: { subject: string | null; from: string | null; to: string | null; bodyText: string | null; bodyHtml: string | null }): string {
  const body = m.bodyText
    ? m.bodyText.split(/\r?\n/).filter((l) => !l.trim().startsWith(">")).join("\n")
    : toPreview(null, m.bodyHtml, MAX_INDEX_CHARS);
  return [m.subject, m.from, m.to, body].filter(Boolean).join("\n").slice(0, MAX_INDEX_CHARS);
}

export const toTsvector = (text: string): SQL => sql`to_tsvector(${TS_CONFIG}::regconfig, ${text})`;
