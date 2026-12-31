import { randomBytes } from "node:crypto";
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

/** A file the user attached to an email they send (D108). Checked by `outgoing-files.ts`. */
export type OutgoingFile = { name: string; type: string; data: Uint8Array };

const SAFE_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/i;

/** The file's name as a header parameter: an ASCII fallback plus the exact UTF-8 name (RFC 2231). */
function fileParams(name: string): { ascii: string; star: string } {
  const plain = clean(name).replace(/[\\/]/g, "_").slice(0, 150) || "attachment";
  const ascii = plain.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const star = encodeURIComponent(plain).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return { ascii, star };
}

/** A new UTF-8 message (not a reply), base64url-encoded for messages.send. */
export function buildMessage(from: string, to: string, subject: string, body: string, cc?: string): string {
  return buildReply(from, { to, subject, inReplyTo: null, references: null }, body, cc);
}

/** The raw MIME bytes of a new message; with files it is multipart/mixed (D108). */
export function buildMessageMime(from: string, to: string, subject: string, body: string, cc?: string, files: OutgoingFile[] = []): Buffer {
  return buildReplyMime(from, { to, subject, inReplyTo: null, references: null }, body, cc, files);
}

/** A plain-text UTF-8 reply, base64url-encoded for Gmail's messages.send. */
export function buildReply(from: string, h: ReplyHeaders, body: string, cc?: string): string {
  return buildReplyMime(from, h, body, cc).toString("base64url");
}

/** The raw MIME bytes of a reply. Without files: one text/plain part, as before. */
export function buildReplyMime(from: string, h: ReplyHeaders, body: string, cc?: string, files: OutgoingFile[] = []): Buffer {
  const to = clean(h.to);
  if (!parseAddress(to).email?.includes("@")) throw new Error("reply has no recipient");
  const head = [
    `From: ${clean(from)}`,
    `To: ${to}`,
    ...(cc && clean(cc) ? [`Cc: ${clean(cc)}`] : []),
    `Subject: ${encodeWord(clean(h.subject))}`,
    ...(h.inReplyTo ? [`In-Reply-To: ${h.inReplyTo}`] : []),
    ...(h.references ? [`References: ${h.references}`] : []),
    "MIME-Version: 1.0",
  ];
  const text = wrap76(Buffer.from(body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64"));
  const textHead = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64"];
  if (files.length === 0) return Buffer.from([...head, ...textHead, "", text].join("\r\n"), "utf8");

  // A random boundary can't appear in base64 text, so no part can end the message early.
  const boundary = `evok_${randomBytes(12).toString("hex")}`;
  const lines = [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`, ...textHead, "", text];
  for (const f of files) {
    const { ascii, star } = fileParams(f.name);
    const type = SAFE_TYPE.test(f.type) ? f.type.toLowerCase() : "application/octet-stream";
    lines.push(
      `--${boundary}`,
      `Content-Type: ${type}; name="${ascii}"`,
      `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${star}`,
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(Buffer.from(f.data).toString("base64")),
    );
  }
  lines.push(`--${boundary}--`, "");
  return Buffer.from(lines.join("\r\n"), "utf8");
}
