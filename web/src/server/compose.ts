import "server-only";
import type { Db } from "@/db";
import type { Account } from "@/db/schema";
import { getAccountForUser, getOwnedAccount } from "./accounts";
import { buildMessage, buildMessageMime, type OutgoingFile } from "./drafts/mime";
import type { GmailClient } from "./google/gmail";
import { HttpError } from "./http";

/** A new email written in Evok (D61): sent only when the user taps Send, from one of their accounts. */

export const MAX_RECIPIENTS = 20;
const MAX_SUBJECT = 300;
const MAX_BODY = 50_000;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export type ComposeInput = { accountId: string | null; to: string[]; cc: string[]; subject: string; body: string };

/** "a@x.com, b@y.com" or "Ada <a@x.com>; b@y.com": bare addresses, checked one by one. */
export function parseRecipients(value: unknown, field: string): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (typeof value !== "string" || value.length > 4000) throw new HttpError(400, `invalid_${field}`);
  const out: string[] = [];
  // Split on , ; or a line break, but not inside "quoted names" or <addresses>.
  for (const part of value.match(/(?:"[^"]*"|<[^>]*>|[^,;\n"<])+/g) ?? []) {
    const raw = part.trim();
    if (!raw) continue;
    const email = (/<([^<>]+)>\s*$/.exec(raw)?.[1] ?? raw).trim().toLowerCase();
    if (!EMAIL.test(email)) throw new HttpError(400, `invalid_${field}`);
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

export function parseComposeInput(body: unknown): ComposeInput {
  if (!body || typeof body !== "object") throw new HttpError(400, "invalid_body");
  const b = body as Record<string, unknown>;
  const to = parseRecipients(b.to, "to");
  const cc = parseRecipients(b.cc, "cc").filter((e) => !to.includes(e));
  if (to.length === 0) throw new HttpError(400, "invalid_to");
  if (to.length + cc.length > MAX_RECIPIENTS) throw new HttpError(400, "too_many_recipients");
  const subject = b.subject ?? "";
  const text = b.body ?? "";
  if (typeof subject !== "string" || subject.length > MAX_SUBJECT) throw new HttpError(400, "invalid_subject");
  if (typeof text !== "string" || text.length > MAX_BODY) throw new HttpError(400, "invalid_body_text");
  if (!subject.trim() && !text.trim()) throw new HttpError(400, "empty_message");
  const accountId = b.accountId ?? null;
  if (accountId !== null && typeof accountId !== "string") throw new HttpError(400, "invalid_account");
  return { accountId, to, cc, subject: subject.trim(), body: text };
}

/** The account to send from: the one asked for (must be the user's), else the primary one. */
export async function senderAccount(db: Db, userId: string, accountId: string | null): Promise<Account> {
  return accountId ? getOwnedAccount(db, userId, accountId) : getAccountForUser(db, userId);
}

export async function sendNewEmail(
  db: Db,
  userId: string,
  input: ComposeInput,
  gmailFor: (a: Account) => GmailClient,
  files: OutgoingFile[] = [],
): Promise<{ sent: true; from: string }> {
  const account = await senderAccount(db, userId, input.accountId);
  const to = input.to.join(", ");
  const cc = input.cc.join(", ") || undefined;
  // D108: with files, the raw message goes through Gmail's upload endpoint.
  if (files.length) await gmailFor(account).sendMime(buildMessageMime(account.email, to, input.subject, input.body, cc, files));
  else await gmailFor(account).sendMessage(buildMessage(account.email, to, input.subject, input.body, cc));
  return { sent: true, from: account.email };
}
