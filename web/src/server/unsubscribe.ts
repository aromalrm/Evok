import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { isIP } from "node:net";
import type { Db } from "@/db";
import { accounts, messages, threads, type Account } from "@/db/schema";
import { isUuid } from "./actions";
import { buildMessage } from "./drafts/mime";
import { GoogleApiError } from "./google/fetch";
import type { GmailClient, GmailMessage } from "./google/gmail";
import { HttpError } from "./http";

/**
 * M9: one-tap unsubscribe from the List-Unsubscribe header (RFC 2369) of the newest message the
 * user received in a thread. Preferred: RFC 8058 one-click (an HTTPS POST from the server, no
 * browser, no cookies). Then a mailto (sent from the user's Gmail). Then a plain link the app
 * opens. The header is read from Gmail when needed, so nothing new is stored (PRD D43).
 * Never log the URLs or addresses: they often carry the user's address or a token.
 */

export type UnsubscribeMethod = "one_click" | "mailto" | "link";
export type UnsubscribeOptions = { oneClick: URL | null; link: URL | null; mailto: { to: string; subject: string; body: string } | null };

const header = (m: GmailMessage, name: string) =>
  m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

/** True for a public https URL a server may POST to: no credentials, IPs, local names or odd ports. */
export function isSafeUnsubscribeUrl(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") || isIP(host)) return false;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)) return false;
  return true;
}

/** Parses `<mailto:...>, <https://...>` and the RFC 8058 `List-Unsubscribe-Post` header. */
export function parseUnsubscribe(list: string | null, post: string | null): UnsubscribeOptions {
  const out: UnsubscribeOptions = { oneClick: null, link: null, mailto: null };
  if (!list) return out;
  const oneClickAllowed = !!post && /^\s*List-Unsubscribe\s*=\s*One-Click\s*$/i.test(post);
  for (const match of list.matchAll(/<([^>]{1,2048})>/g)) {
    let url: URL;
    try {
      url = new URL(match[1].trim());
    } catch {
      continue;
    }
    if (url.protocol === "https:" && !out.link && isSafeUnsubscribeUrl(url)) {
      out.link = url;
      if (oneClickAllowed) out.oneClick = url;
    } else if (url.protocol === "mailto:" && !out.mailto) {
      const to = decodeURIComponent(url.pathname).trim();
      if (/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to)) {
        const subject = (url.searchParams.get("subject") ?? "").slice(0, 200).trim() || "Unsubscribe";
        const body = (url.searchParams.get("body") ?? "").slice(0, 1000).trim() || "Unsubscribe";
        out.mailto = { to, subject, body };
      }
    }
  }
  return out;
}

export function methodOf(o: UnsubscribeOptions): UnsubscribeMethod | null {
  return o.oneClick ? "one_click" : o.mailto ? "mailto" : o.link ? "link" : null;
}

async function ownedNewestReceived(db: Db, userId: string, threadId: string) {
  if (!isUuid(threadId)) throw new HttpError(404, "thread_not_found");
  const [row] = await db
    .select({ account: accounts, gmailMessageId: messages.gmailMessageId })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .innerJoin(messages, eq(messages.threadId, threads.id))
    .where(and(eq(threads.id, threadId), eq(accounts.userId, userId), eq(messages.isSentByUser, false)))
    .orderBy(desc(messages.sentAt))
    .limit(1);
  if (!row) throw new HttpError(404, "thread_not_found");
  return row;
}

async function readOptions(gmail: GmailClient, gmailMessageId: string): Promise<UnsubscribeOptions> {
  try {
    const m = await gmail.getUnsubscribeHeaders(gmailMessageId);
    return parseUnsubscribe(header(m, "List-Unsubscribe"), header(m, "List-Unsubscribe-Post"));
  } catch (err) {
    if (err instanceof GoogleApiError) throw new HttpError(502, "gmail_error");
    throw err;
  }
}

/** Which unsubscribe a thread offers, if any. */
export async function unsubscribeMethod(db: Db, userId: string, threadId: string, gmailFor: (a: Account) => GmailClient) {
  const { account, gmailMessageId } = await ownedNewestReceived(db, userId, threadId);
  const o = await readOptions(gmailFor(account), gmailMessageId);
  const method = methodOf(o);
  // A plain link is opened by the app, so it needs the URL up front (a tap, not a popup later).
  return method === "link" ? { method, url: o.link!.href } : { method };
}

/**
 * Unsubscribes. One-click and mailto happen here; for a plain link the reply carries the URL
 * for the app to open (the sender's page may need a click). The thread itself is not changed:
 * the app marks it done through the normal action queue, so it can be undone.
 */
export async function unsubscribe(
  db: Db,
  userId: string,
  threadId: string,
  gmailFor: (a: Account) => GmailClient,
  f: typeof fetch = fetch,
): Promise<{ method: UnsubscribeMethod; done: boolean; url?: string }> {
  const { account, gmailMessageId } = await ownedNewestReceived(db, userId, threadId);
  const gmail = gmailFor(account);
  const o = await readOptions(gmail, gmailMessageId);

  if (o.oneClick) {
    let ok = false;
    try {
      const res = await f(o.oneClick.href, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Evok-Unsubscribe/1.0" },
        body: "List-Unsubscribe=One-Click",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      ok = res.status < 400;
    } catch {
      ok = false;
    }
    if (ok) return { method: "one_click", done: true };
    // The sender's endpoint failed: fall through to mailto, then the link.
  }
  if (o.mailto) {
    try {
      await gmail.sendMessage(buildMessage(account.email, o.mailto.to, o.mailto.subject, o.mailto.body));
      return { method: "mailto", done: true };
    } catch (err) {
      if (!o.link) throw err instanceof GoogleApiError ? new HttpError(502, "gmail_error") : err;
    }
  }
  if (o.link) return { method: "link", done: false, url: o.link.href };
  if (o.oneClick) throw new HttpError(502, "unsubscribe_failed");
  throw new HttpError(422, "no_unsubscribe");
}
