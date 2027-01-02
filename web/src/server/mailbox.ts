import "server-only";
import { inviteOf, type Invite } from "./invite";
import { GoogleApiError, RATE_LIMIT_REASONS } from "./google/fetch";
import type { GmailClient, GmailMessage, GmailPart } from "./google/gmail";
import { GoogleAuthExpiredError } from "./google/oauth";
import { HttpError } from "./http";
import { attachmentsOf } from "./attachments";
import { proxiedImageUrl } from "./images";
import { sanitizeEmailHtml } from "./sanitize";
import { fitThread } from "./thread-fit";
import { decodeSnippet, extractBodies, parseAddress } from "./sync/parse";
import type { ThreadMessage } from "./threads";

/**
 * Gmail's folders, read live (D61). Evok stores only the inbox it triages; a folder is fetched
 * from Gmail when the user opens it and is not stored.
 */
export const MAILBOXES = {
  all: { label: undefined, spamTrash: false },
  starred: { label: "STARRED", spamTrash: false },
  important: { label: "IMPORTANT", spamTrash: false },
  sent: { label: "SENT", spamTrash: false },
  drafts: { label: "DRAFT", spamTrash: false },
  spam: { label: "SPAM", spamTrash: true },
  trash: { label: "TRASH", spamTrash: true },
} as const;

export type Mailbox = keyof typeof MAILBOXES;

export const MAILBOX_PAGE = 20;
const CONCURRENCY = 4;

export function parseMailbox(value: string | null): Mailbox {
  if (value && Object.hasOwn(MAILBOXES, value)) return value as Mailbox;
  throw new HttpError(400, "invalid_mailbox");
}

/** Gmail thread ids are hex; anything else never reaches the Gmail URL. */
export function parseGmailId(value: string | null): string {
  if (value && /^[0-9a-f]{1,32}$/i.test(value)) return value;
  throw new HttpError(404, "thread_not_found");
}

/** Page tokens are Gmail's own (digits and letters); refuse anything that isn't. */
function parseCursor(value: string | null): string | undefined {
  if (!value) return undefined;
  if (/^[A-Za-z0-9_-]{1,200}$/.test(value)) return value;
  throw new HttpError(400, "invalid_cursor");
}

export type MailboxItem = {
  id: string;
  subject: string | null;
  from: { name: string | null; email: string | null };
  preview: string;
  lastMessageAt: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
};

const header = (part: GmailPart | undefined, name: string) =>
  part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

const dateOf = (m: GmailMessage) => {
  const t = Number(m.internalDate);
  return Number.isFinite(t) && t > 0 ? t : 0;
};

const mine = (m: GmailMessage) => (m.labelIds ?? []).some((l) => l === "SENT" || l === "DRAFT");

/** Who a row is about: the latest other sender, or whom the user wrote to (Sent, Drafts). */
function person(box: Mailbox, list: GmailMessage[]): string | null {
  const last = list[list.length - 1];
  // Whom the user wrote to: their own latest message, not a reply someone sent back to them.
  if (box === "sent" || box === "drafts") return header((list.filter(mine).pop() ?? last).payload, "To");
  const other = list.filter((m) => !mine(m)).pop();
  return other ? header(other.payload, "From") : header(last.payload, "To");
}

/** One page of a folder: the newest threads, headers and previews only (no bodies). */
export async function listMailbox(gmail: GmailClient, box: Mailbox, cursor: string | null): Promise<{ items: MailboxItem[]; nextCursor: string | null }> {
  const { label, spamTrash } = MAILBOXES[box];
  const page = await gmail.listThreads({ labelId: label, includeSpamTrash: spamTrash, maxResults: MAILBOX_PAGE, pageToken: parseCursor(cursor) });
  const ids = (page.threads ?? []).map((t) => t.id);
  const items: (MailboxItem | null)[] = new Array(ids.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      try {
        const t = await gmail.getThreadHeaders(ids[i]);
        const all = t.messages ?? [];
        // In Drafts the draft is the point; elsewhere a thread's unsent drafts are not shown.
        const shown = box === "drafts" ? all : all.filter((m) => !(m.labelIds ?? []).includes("DRAFT"));
        const list = (shown.length ? shown : all).slice().sort((a, b) => dateOf(a) - dateOf(b));
        const last = list[list.length - 1];
        if (!last) continue;
        const labels = new Set(list.flatMap((m) => m.labelIds ?? []));
        items[i] = {
          id: t.id,
          subject: header(list[0].payload, "Subject") ?? header(last.payload, "Subject"),
          from: parseAddress(person(box, list)),
          preview: decodeSnippet(last.snippet ?? "").slice(0, 240),
          lastMessageAt: new Date(dateOf(last)).toISOString(),
          messageCount: list.length,
          unread: labels.has("UNREAD"),
          starred: labels.has("STARRED"),
        };
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) throw err;
        if (err instanceof GoogleApiError && (err.status === 429 || (err.status === 403 && RATE_LIMIT_REASONS.has(err.reason)))) throw err;
        // A thread deleted between list and fetch: skip it. Log the class only, never content.
        console.error("mailbox thread skipped", (err as Error)?.name);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
  return { items: items.filter((x): x is MailboxItem => x !== null), nextCursor: page.nextPageToken ?? null };
}

export type MailboxThread = { id: string; subject: string | null; messages: ThreadMessage[] };


/** A whole thread from Gmail, exactly as sent: every message's full body, HTML sanitised. */
/** Who is reading, for picture and attachment links (D70). */
export type ReaderContext = { userId: string; accountId: string; accountEmail: string };

export async function getMailboxThread(gmail: GmailClient, gmailThreadId: string, box: Mailbox = "all", reader?: ReaderContext): Promise<MailboxThread> {
  const t = await gmail.getThread(parseGmailId(gmailThreadId));
  const sorted = (t.messages ?? []).slice().sort((a, b) => dateOf(a) - dateOf(b));
  // An unsent draft is not part of the conversation; only Drafts shows it (as the folder list does).
  const sent = box === "drafts" ? sorted : sorted.filter((m) => !(m.labelIds ?? []).includes("DRAFT"));
  const all = sent.length ? sent : sorted;
  if (all.length === 0) throw new HttpError(404, "thread_not_found");
  return {
    id: t.id,
    subject: header(all[0].payload, "Subject"),
    messages: fitThread(all.map((m) => {
      const { text, html } = extractBodies(m.payload);
      const labels = m.labelIds ?? [];
      const gmailUrl = `https://mail.google.com/mail/?authuser=${encodeURIComponent(reader?.accountEmail ?? "")}#all/${encodeURIComponent(t.id)}`;
      const carried = reader ? attachmentsOf(m.payload, { accountId: reader.accountId, messageId: m.id, gmailUrl }, html) : null;
      return {
        id: m.id,
        from: parseAddress(header(m.payload, "From")),
        to: header(m.payload, "To"),
        cc: header(m.payload, "Cc"),
        sentAt: new Date(dateOf(m)).toISOString(),
        text: text ? text : html ? null : decodeSnippet(m.snippet ?? "") || null,
        html: html ? sanitizeEmailHtml(html, reader ? { image: (u) => proxiedImageUrl(reader.userId, u), cid: carried!.cid } : {}) : null,
        isSentByUser: labels.includes("SENT") || labels.includes("DRAFT"),
        ...(carried ? { attachments: carried.attachments } : {}),
        ...inviteField(m.payload, reader?.accountId),
      };
    })),
  };
}

function inviteField(payload: Parameters<typeof inviteOf>[0], accountId?: string): { invite?: Invite } {
  const invite = inviteOf(payload);
  return invite ? { invite: accountId ? { ...invite, accountId } : invite } : {};
}
