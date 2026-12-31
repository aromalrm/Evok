import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, senderStats } from "@/db/schema";
import { parseAddress } from "./sync/parse";

/**
 * Recipient suggestions for the To and Cc fields (D108). Built from mail Evok already keeps:
 * people you wrote to count most, then people you replied to, then people who wrote to you.
 * Nothing new is stored; the browser gets the list once and filters it as you type.
 */
export type Contact = { email: string; name: string | null };

export const MAX_CONTACTS = 300;
/** How many recent messages are read to build the list. */
const RECENT_MESSAGES = 3000;
const SENT_WEIGHT = 5;
const REPLIED_WEIGHT = 3;
const RECEIVED_WEIGHT = 1;

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
/** Machine senders nobody writes to. */
const NO_REPLY = /(^|[._+-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([._+-]|@)/i;

/** "Ada <a@x.com>, \"Lee, B\" <b@y.com>" into each address. Quoted names may hold commas. */
export function splitAddresses(value: string | null): { name: string | null; email: string }[] {
  if (!value) return [];
  const out: { name: string | null; email: string }[] = [];
  for (const part of value.match(/(?:"[^"]*"|<[^>]*>|[^,;"<])+/g) ?? []) {
    const { name, email } = parseAddress(part.trim());
    if (email && EMAIL.test(email)) out.push({ name: name?.replace(/^"|"$/g, "").trim() || null, email });
  }
  return out;
}

type Tally = { email: string; name: string | null; score: number; last: number };

export function rankContacts(
  rows: { from: string | null; to: string | null; cc: string | null; isSentByUser: boolean; sentAt: Date }[],
  replied: { senderEmail: string; repliedCount: number }[],
  own: string[],
): Contact[] {
  const mine = new Set(own.map((e) => e.toLowerCase()));
  const tally = new Map<string, Tally>();
  const add = (a: { name: string | null; email: string }, weight: number, at: number) => {
    if (mine.has(a.email) || NO_REPLY.test(a.email)) return;
    const t = tally.get(a.email) ?? { email: a.email, name: null, score: 0, last: 0 };
    t.score += weight;
    // Rows come newest first, so the first name seen is the latest one.
    if (!t.name && a.name && a.name.toLowerCase() !== a.email) t.name = a.name;
    t.last = Math.max(t.last, at);
    tally.set(a.email, t);
  };
  for (const r of rows) {
    const at = r.sentAt.getTime();
    if (r.isSentByUser) for (const a of [...splitAddresses(r.to), ...splitAddresses(r.cc)]) add(a, SENT_WEIGHT, at);
    else for (const a of splitAddresses(r.from)) add(a, RECEIVED_WEIGHT, at);
  }
  for (const s of replied) {
    const t = tally.get(s.senderEmail.toLowerCase());
    if (t && s.repliedCount > 0) t.score += REPLIED_WEIGHT * s.repliedCount;
  }
  return [...tally.values()]
    .sort((a, b) => b.score - a.score || b.last - a.last)
    .slice(0, MAX_CONTACTS)
    .map(({ email, name }) => ({ email, name }));
}

/** Contacts across all of the user's Gmail accounts. */
export async function listContacts(db: Db, userId: string): Promise<Contact[]> {
  const owned = await db.select({ id: accounts.id, email: accounts.email }).from(accounts).where(eq(accounts.userId, userId));
  if (owned.length === 0) return [];
  const ids = owned.map((a) => a.id);
  const [rows, replied] = await Promise.all([
    db
      .select({ from: messages.from, to: messages.to, cc: messages.cc, isSentByUser: messages.isSentByUser, sentAt: messages.sentAt })
      .from(messages)
      .where(inArray(messages.accountId, ids))
      .orderBy(desc(messages.sentAt))
      .limit(RECENT_MESSAGES),
    db.select({ senderEmail: senderStats.senderEmail, repliedCount: senderStats.repliedCount }).from(senderStats).where(inArray(senderStats.accountId, ids)),
  ]);
  return rankContacts(rows, replied, owned.map((a) => a.email));
}
