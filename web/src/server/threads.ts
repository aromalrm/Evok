import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import type { Account } from "@/db/schema";
import type { GmailClient } from "./google/gmail";
import { getMailboxThread } from "./mailbox";
import { fitThread } from "./thread-fit";
import { accounts, messages, threads } from "@/db/schema";
import { isUuid } from "./actions";
import { decrypt } from "./crypto";
import type { Attachment } from "./attachments";
import type { Invite } from "./invite";
import { HttpError } from "./http";
import { proxiedImageUrl } from "./images";
import { sanitizeEmailHtml } from "./sanitize";
import { isShortCopy } from "./retention";
import { parseAddress } from "./sync/parse";

export type ThreadMessage = {
  id: string;
  from: { name: string | null; email: string | null };
  to: string | null;
  cc: string | null;
  sentAt: string;
  text: string | null;
  html: string | null;
  isSentByUser: boolean;
  /** D70: files to open or download (pictures shown inside the email aren't listed again). */
  attachments?: Attachment[];
  /** D115: a calendar invite carried by the email, for the invite card. */
  invite?: Invite;
  /**
   * D117: only Evok's short copy is here (emails past 30 days keep 400 characters, D75) because
   * Gmail couldn't be reached; the app says so and offers Gmail, instead of passing it off as the email.
   */
  preview?: boolean;
  /** D117: the thread in Gmail, for "Open in Gmail" on a preview. */
  gmailUrl?: string;
  /** D70: shortened to fit the thread in one response (see `fitThread`). */
  shortened?: boolean;
};

export type ThreadDetail = {
  id: string;
  subject: string | null;
  state: "inbox" | "done" | "later";
  snoozeUntil: string | null;
  messages: ThreadMessage[];
  /** D116: true when Gmail didn't answer in time and this is Evok's saved copy (no invite card, fewer files); the app asks again once. */
  saved?: boolean;
};

/** D70: how long to wait for the complete email from Gmail before showing Evok's saved copy. */
const LIVE_TIMEOUT_MS = 4000;

/**
 * A full thread for its owner, with bodies decrypted and HTML sanitised. With `live`, the email
 * is read fresh from Gmail (D70): every part, its pictures and its files, even for mail saved
 * before Evok kept all of that; Evok's saved copy is the fallback when Gmail is slow or fails.
 */
export async function getThreadDetail(
  db: Db,
  userId: string,
  threadId: string,
  live?: { gmailFor: (account: Account) => GmailClient; timeoutMs?: number },
): Promise<ThreadDetail> {
  if (!isUuid(threadId)) throw new HttpError(404, "thread_not_found");
  const [thread] = await db
    .select({ id: threads.id, subject: threads.subject, state: threads.state, snoozeUntil: threads.snoozeUntil, gmailThreadId: threads.gmailThreadId, account: accounts })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(and(eq(threads.id, threadId), eq(accounts.userId, userId)))
    .limit(1);
  if (!thread) throw new HttpError(404, "thread_not_found");

  const base = { id: thread.id, subject: thread.subject, state: thread.state, snoozeUntil: thread.snoozeUntil?.toISOString() ?? null };
  if (live) {
    const fresh = await withTimeout(
      getMailboxThread(live.gmailFor(thread.account), thread.gmailThreadId, "all", { userId, accountId: thread.account.id, accountEmail: thread.account.email }),
      live.timeoutMs ?? LIVE_TIMEOUT_MS,
    ).catch(() => null);
    if (fresh?.messages.length) return { ...base, messages: fresh.messages };
  }

  const rows = await db.select().from(messages).where(eq(messages.threadId, thread.id)).orderBy(asc(messages.sentAt));
  return {
    ...base,
    ...(live ? { saved: true } : {}),
    messages: fitThread(rows.map((m) => ({
      id: m.id,
      from: parseAddress(m.from),
      to: m.to,
      cc: m.cc,
      sentAt: m.sentAt.toISOString(),
      text: m.bodyTextEnc ? decrypt(m.bodyTextEnc) : null,
      html: m.bodyHtmlEnc ? sanitizeEmailHtml(decrypt(m.bodyHtmlEnc), { image: (u) => proxiedImageUrl(userId, u) }) : null,
      isSentByUser: m.isSentByUser,
      ...(isShortCopy(m.bodyTextEnc, m.bodyHtmlEnc)
        ? { preview: true, gmailUrl: `https://mail.google.com/mail/?authuser=${encodeURIComponent(thread.account.email)}#all/${encodeURIComponent(thread.gmailThreadId)}` }
        : {}),
    }))),
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}
