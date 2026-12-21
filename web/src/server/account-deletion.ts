import "server-only";
import { and, asc, eq, ne } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { forgetAccessToken } from "./accounts";
import { deleteAvatar, storageConfig } from "./avatar";
import { decrypt } from "./crypto";
import type { GmailClient } from "./google/gmail";
import { revokeToken } from "./google/oauth";
import { HttpError } from "./http";

export function parseDeleteInput(body: unknown): void {
  if (!body || typeof body !== "object" || (body as { confirm?: unknown }).confirm !== "delete") {
    throw new HttpError(400, "confirmation_required");
  }
}

/** Stops Gmail push and revokes Google access for one account. Best effort; true if revoked. */
async function releaseGoogle(account: Account, gmailFor: (account: Account) => GmailClient, f: typeof fetch): Promise<boolean> {
  let revoked = true;
  try {
    await gmailFor(account).stopWatch();
  } catch (err) {
    console.error("gmail stop failed during deletion", (err as Error)?.name);
  }
  try {
    if (!(await revokeToken(decrypt(account.refreshTokenEnc), f))) revoked = false;
  } catch (err) {
    revoked = false;
    console.error("google revoke failed during deletion", (err as Error)?.name);
  }
  forgetAccessToken(account.id);
  return revoked;
}

/**
 * Disconnects one Gmail account (M10): stops push, revokes its Google grant and deletes its mail,
 * rankings, drafts and search index (they cascade from the account row). The user's last account
 * cannot be disconnected; deleting the whole Evok account does that. If it was the primary
 * account, the user's address moves to the next one.
 */
export async function disconnectAccount(
  db: Db,
  userId: string,
  accountId: string,
  gmailFor: (account: Account) => GmailClient,
  f: typeof fetch = fetch,
): Promise<{ disconnected: true; googleRevoked: boolean }> {
  const owned = await db.select().from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.createdAt), asc(accounts.id));
  const account = owned.find((a) => a.id === accountId);
  if (!account) throw new HttpError(404, "account_not_found");
  if (owned.length === 1) throw new HttpError(409, "last_account");
  const googleRevoked = await releaseGoogle(account, gmailFor, f);
  await db.transaction(async (tx) => {
    await tx.delete(accounts).where(eq(accounts.id, account.id));
    const [next] = await tx
      .select({ email: accounts.email })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), ne(accounts.id, account.id)))
      .orderBy(asc(accounts.createdAt), asc(accounts.id))
      .limit(1);
    if (next) await tx.update(users).set({ email: next.email }).where(and(eq(users.id, userId), eq(users.email, account.email)));
  });
  return { disconnected: true, googleRevoked };
}

/**
 * PRD: "Account deletion removes all data and revokes Google access." Push notifications are
 * stopped and the Google grant revoked first (best effort: a Google outage must not keep the
 * user's data here), then the user row is deleted and every table cascades from it.
 */
export async function deleteAccount(
  db: Db,
  userId: string,
  gmailFor: (account: Account) => GmailClient,
  f: typeof fetch = fetch,
): Promise<{ deleted: true; googleRevoked: boolean }> {
  const owned = await db.select().from(accounts).where(eq(accounts.userId, userId));
  let googleRevoked = true;
  for (const account of owned) {
    if (!(await releaseGoogle(account, gmailFor, f))) googleRevoked = false;
  }
  // The profile photo lives outside the database, so it does not cascade (D60). Best effort too.
  const cfg = storageConfig();
  if (cfg) {
    try {
      await deleteAvatar(cfg, userId, f);
    } catch (err) {
      console.error("photo delete failed during deletion", (err as Error)?.name);
    }
  }
  const removed = await db.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
  if (removed.length === 0) throw new HttpError(404, "account_not_found");
  return { deleted: true, googleRevoked };
}
