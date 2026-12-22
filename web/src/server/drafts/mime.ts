import type { GmailMessage } from "../google/gmail";
import { parseAddress } from "../sync/parse";

/** A header value with no line breaks, so content can never add or split headers. */
function clean(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

/** RFC 2047 encoding for non-ASCII header text. */
function encodeWord(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function wrap76(b64: string): string {
  return b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

export type ReplyHeaders = { to: string; subject: string; inReplyTo: string | null; references: string | null };

const header = (m: GmailMessage, name: string) =>
  m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

/** Works out To, Subject and threading headers for a reply to `original`. */
export function replyHeaders(original: GmailMessage, fallbackSubject: string | null): ReplyHeaders {
  const to = clean(header(original, "Reply-To") ?? header(original, "From") ?? "");
  const subject = clean(header(original, "Subject") ?? fallbackSubject ?? "");
  const messageId = header(original, "Message-ID");
  const refs = header(original, "References");
  return {
    to,
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`.trimEnd(),
    inReplyTo: messageId ? clean(messageId) : null,
    references: messageId ? clean([refs, messageId].filter(Boolean).join(" ")) : refs ? clean(refs) : null,
  };
}

/** A new plain-text UTF-8 message (not a reply), base64url-encoded for messages.send. */
export function buildMessage(from: string, to: string, subject: string, body: string, cc?: string): string {
  return buildReply(from, { to, subject, inReplyTo: null, references: null }, body, cc);
}

/** A plain-text UTF-8 reply, base64url-encoded for Gmail's messages.send. */
export function buildReply(from: string, h: ReplyHeaders, body: string, cc?: string): string {
  const to = clean(h.to);
  if (!parseAddress(to).email?.includes("@")) throw new Error("reply has no recipient");
  const lines = [
    `From: ${clean(from)}`,
    `To: ${to}`,
    ...(cc && clean(cc) ? [`Cc: ${clean(cc)}`] : []),
    `Subject: ${encodeWord(clean(h.subject))}`,
    ...(h.inReplyTo ? [`In-Reply-To: ${h.inReplyTo}`] : []),
    ...(h.references ? [`References: ${h.references}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64")),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}
