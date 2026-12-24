import "server-only";
import type { GmailClient, GmailPart } from "./google/gmail";

/**
 * D70: what an email carries. Pictures inside the email (signatures, screenshots: `cid:` in its
 * HTML) show in place; files (PDFs, invoices, photos) are listed under it to open or download.
 * All are read from Gmail when the user opens the email; nothing is stored.
 */

export type Attachment = {
  name: string;
  type: string;
  size: number;
  /** Evok's address for it, or null when it's too big to pass through (then `gmailUrl`). */
  url: string | null;
  gmailUrl?: string;
};

/** Under Vercel's 4.5 MB response limit. */
export const MAX_ATTACHMENT_BYTES = 4_000_000;
export const GMAIL_ID = /^[0-9a-f]{8,32}$/i;
export const PART_ID = /^[0-9]+(\.[0-9]+){0,9}$/;

type Found = { part: GmailPart; partId: string; name: string; type: string; size: number; contentId: string | null };

function header(part: GmailPart, name: string): string | null {
  return part.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;
}

/** Every attachment-like part: a file name, or a body stored apart from the message. */
function filesIn(root: GmailPart | undefined): Found[] {
  const out: Found[] = [];
  const walk = (p: GmailPart) => {
    // A text or HTML part with no file name is the email's own body, not an attachment.
    const isBody = !p.filename && (p.mimeType === "text/plain" || p.mimeType === "text/html");
    if (p.partId && PART_ID.test(p.partId) && (p.filename || p.body?.attachmentId) && !p.parts?.length && !isBody) {
      const cid = header(p, "Content-ID")?.trim().replace(/^<|>$/g, "") || null;
      out.push({ part: p, partId: p.partId, name: p.filename || "attachment", type: (p.mimeType ?? "application/octet-stream").toLowerCase(), size: p.body?.size ?? 0, contentId: cid });
    }
    p.parts?.forEach(walk);
  };
  if (root) walk(root);
  return out;
}

export function attachmentUrl(accountId: string, messageId: string, partId: string): string {
  return `/api/attachment?account=${encodeURIComponent(accountId)}&message=${encodeURIComponent(messageId)}&part=${encodeURIComponent(partId)}`;
}

/**
 * The files to list under one message, and a lookup for the pictures its HTML shows inside it
 * (those aren't listed again, as in Gmail).
 */
export function attachmentsOf(
  payload: GmailPart | undefined,
  ctx: { accountId: string; messageId: string; gmailUrl: string },
  html: string | null,
): { attachments: Attachment[]; cid: (contentId: string) => string | null } {
  const files = filesIn(payload);
  const shown = new Set<string>();
  for (const m of (html ?? "").matchAll(/cid:([^"')\s>]+)/gi)) shown.add(decodeURIComponent(m[1]).replace(/^<|>$/g, "").toLowerCase());
  const byCid = new Map<string, Found>();
  for (const f of files) if (f.contentId) byCid.set(f.contentId.toLowerCase(), f);
  const urlOf = (f: Found) => (f.size > MAX_ATTACHMENT_BYTES ? null : attachmentUrl(ctx.accountId, ctx.messageId, f.partId));
  return {
    attachments: files
      .filter((f) => !(f.contentId && shown.has(f.contentId.toLowerCase())))
      .map((f) => {
        const url = urlOf(f);
        return { name: f.name, type: f.type, size: f.size, url, ...(url ? {} : { gmailUrl: ctx.gmailUrl }) };
      }),
    cid: (contentId) => {
      const f = byCid.get(contentId.toLowerCase());
      return f ? urlOf(f) : null;
    },
  };
}

/** An attachment's bytes, read from Gmail by its part; null when there's no such part or it's too big. */
export async function readAttachment(gmail: GmailClient, messageId: string, partId: string): Promise<{ body: Uint8Array; type: string; name: string } | null> {
  const message = await gmail.getFullMessage(messageId);
  const found = filesIn(message.payload).find((f) => f.partId === partId);
  if (!found || found.size > MAX_ATTACHMENT_BYTES) return null;
  let data = found.part.body?.data;
  if (!data && found.part.body?.attachmentId) data = (await gmail.getAttachment(messageId, found.part.body.attachmentId)).data;
  if (!data) return null;
  const body = new Uint8Array(Buffer.from(data, "base64url"));
  if (body.length > MAX_ATTACHMENT_BYTES) return null;
  return { body, type: found.type, name: found.name };
}

/** Types a browser may show in place; anything else is downloaded, so it can't run on Evok. */
// PDFs are downloaded too: a browser may refuse to show one under the locked-down policy.
const SHOWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function servedType(raw: string): { type: string; inline: boolean } {
  const type = raw === "image/jpg" || raw === "image/pjpeg" ? "image/jpeg" : raw;
  return SHOWABLE.has(type) ? { type, inline: true } : { type: "application/octet-stream", inline: false };
}

/** A Content-Disposition header that can't be broken by the file's name. */
export function disposition(inline: boolean, name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\;]/g, "_").slice(0, 150) || "attachment";
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 150))}`;
}
