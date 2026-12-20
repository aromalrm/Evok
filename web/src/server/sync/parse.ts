import type { GmailMessage, GmailPart, GmailThread } from "../google/gmail";

export type ParsedMessage = {
  gmailMessageId: string;
  from: string | null;
  to: string | null;
  cc: string | null;
  subject: string | null;
  sentAt: Date;
  bodyText: string | null;
  bodyHtml: string | null;
  labels: string[];
  isSentByUser: boolean;
  /** Bulk-mail headers used by the ranking rules. */
  bulkHeaders: BulkHeaders;
};

export type BulkHeaders = {
  listUnsubscribe: boolean;
  listId: boolean;
  precedence: string | null;
  autoSubmitted: string | null;
};

export type ParsedThread = {
  gmailThreadId: string;
  subject: string | null;
  lastMessageAt: Date;
  state: "inbox" | "done";
  messages: ParsedMessage[];
};

const MAX_BODY_CHARS = 200_000;

function header(part: GmailPart | undefined, name: string): string | null {
  const h = part?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? null;
}

function charsetOf(part: GmailPart): string {
  const ct = header(part, "Content-Type") ?? "";
  return /charset="?([^";\s]+)"?/i.exec(ct)?.[1]?.toLowerCase() ?? "utf-8";
}

function decodeData(data: string, charset: string): string {
  const bytes = Buffer.from(data, "base64url");
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Finds the first inline text/plain and text/html bodies in a MIME tree. */
export function extractBodies(root: GmailPart | undefined): { text: string | null; html: string | null } {
  let text: string | null = null;
  let html: string | null = null;
  const walk = (part: GmailPart) => {
    const isAttachment = Boolean(part.filename) || Boolean(part.body?.attachmentId);
    if (!isAttachment && part.body?.data) {
      if (part.mimeType === "text/plain" && text === null) text = decodeData(part.body.data, charsetOf(part));
      if (part.mimeType === "text/html" && html === null) html = decodeData(part.body.data, charsetOf(part));
    }
    part.parts?.forEach(walk);
  };
  if (root) walk(root);
  const cap = (s: string | null) => (s && s.length > MAX_BODY_CHARS ? s.slice(0, MAX_BODY_CHARS) : s);
  return { text: cap(text), html: cap(html) };
}

/** Gmail's snippet escapes a few HTML entities; undo them so it reads as plain text. */
export function decodeSnippet(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) > 0x10ffff ? 0xfffd : Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * `snippetAsBody`: for a headers-only fetch (D57), keep Gmail's preview as the text body until the
 * full message is imported, which replaces it.
 */
export function parseMessage(m: GmailMessage, opts: { snippetAsBody?: boolean } = {}): ParsedMessage {
  const labels = m.labelIds ?? [];
  const bodies = extractBodies(m.payload);
  const text = bodies.text ?? (opts.snippetAsBody && m.snippet ? decodeSnippet(m.snippet) : null);
  const html = bodies.html;
  const internal = Number(m.internalDate);
  return {
    gmailMessageId: m.id,
    from: header(m.payload, "From"),
    to: header(m.payload, "To"),
    cc: header(m.payload, "Cc"),
    subject: header(m.payload, "Subject"),
    sentAt: Number.isFinite(internal) && internal > 0 ? new Date(internal) : new Date(0),
    bodyText: text,
    bodyHtml: html,
    labels,
    isSentByUser: labels.includes("SENT"),
    bulkHeaders: {
      listUnsubscribe: header(m.payload, "List-Unsubscribe") !== null,
      listId: header(m.payload, "List-Id") !== null,
      precedence: header(m.payload, "Precedence")?.trim().toLowerCase() ?? null,
      autoSubmitted: header(m.payload, "Auto-Submitted")?.trim().toLowerCase() ?? null,
    },
  };
}

/** Returns null for threads that hold only drafts. */
export function parseThread(t: GmailThread, opts: { snippetAsBody?: boolean } = {}): ParsedThread | null {
  const messages = (t.messages ?? []).filter((m) => !(m.labelIds ?? []).includes("DRAFT")).map((m) => parseMessage(m, opts));
  if (messages.length === 0) return null;
  messages.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
  const inInbox = messages.some((m) => m.labels.includes("INBOX"));
  return {
    gmailThreadId: t.id,
    subject: messages[0].subject,
    lastMessageAt: messages[messages.length - 1].sentAt,
    state: inInbox ? "inbox" : "done",
    messages,
  };
}

/** Splits a From header like `"Ada Lovelace" <ada@example.com>` into name and email. */
export function parseAddress(value: string | null): { name: string | null; email: string | null } {
  if (!value) return { name: null, email: null };
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
  if (m) return { name: m[1].trim() || null, email: m[2].trim().toLowerCase() };
  return { name: null, email: value.trim().toLowerCase() };
}
