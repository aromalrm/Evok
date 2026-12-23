import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { lookup } from "node:dns/promises";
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

/** True for addresses a server must never be sent to: loopback, private, link-local, CGNAT, multicast, reserved. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (isIP(ip) === 6) {
    return ip === "::" || ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip) || ip.startsWith("64:ff9b:") || ip.startsWith("2001:db8");
  }
  return true; // not an IP at all: refuse
}

type Resolve = (host: string) => Promise<string[]>;
const systemResolve: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
let resolveHost: Resolve = systemResolve;

/** Test hook: answer DNS lookups locally. */
export function setResolverForTesting(r: Resolve | null) {
  resolveHost = r ?? systemResolve;
}

/**
 * A name that looks public can still point at a private address (or be re-pointed by its owner).
 * Before the server POSTs to a sender's URL, every address the name resolves to must be public.
 */
export async function resolvesToPublic(url: URL): Promise<boolean> {
  try {
    const addresses = await resolveHost(url.hostname);
    return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a));
  } catch {
    return false;
  }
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

/** Most threads one check covers: the cards on screen and a few ahead. */
export const MAX_UNSUBSCRIBE_CHECKS = 30;

/**
 * D68: which unsubscribe each of several threads offers, in one request, so the app isn't
 * waiting on one round trip per email. Gmail is asked in parallel (a few at a time). A thread
 * that isn't the user's, or whose headers can't be read, comes back as `null`.
 */
export async function unsubscribeMethods(db: Db, userId: string, threadIds: string[], gmailFor: (a: Account) => GmailClient) {
  const ids = [...new Set(threadIds)].slice(0, MAX_UNSUBSCRIBE_CHECKS);
  const out: Record<string, { method: UnsubscribeMethod | null; url?: string }> = {};
  const clients = new Map<string, GmailClient>();
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { account, gmailMessageId } = await ownedNewestReceived(db, userId, id);
        let gmail = clients.get(account.id);
        if (!gmail) clients.set(account.id, (gmail = gmailFor(account)));
        const o = await readOptions(gmail, gmailMessageId);
        const method = methodOf(o);
        out[id] = method === "link" ? { method, url: o.link!.href } : { method };
      } catch {
        out[id] = { method: null };
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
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
      if (!(await resolvesToPublic(o.oneClick))) throw new Error("unsafe host");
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
