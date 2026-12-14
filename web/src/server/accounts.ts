import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { decrypt, encrypt } from "./crypto";
import { GmailClient } from "./google/gmail";
import { refreshAccessToken, type GoogleIdentity } from "./google/oauth";
import { HttpError } from "./http";

export class MissingRefreshTokenError extends Error {}

/** Creates or updates the user and their Google account after sign-in. */
export async function upsertGoogleAccount(
  db: Db,
  identity: GoogleIdentity,
  refreshToken: string | undefined,
): Promise<{ userId: string; account: Account }> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(accounts).where(eq(accounts.googleSub, identity.sub)).limit(1);
    if (existing) {
      await tx.update(users).set({ name: identity.name, email: identity.email }).where(eq(users.id, existing.userId));
      if (!refreshToken) return { userId: existing.userId, account: existing };
      const [updated] = await tx
        .update(accounts)
        .set({ refreshTokenEnc: encrypt(refreshToken) })
        .where(eq(accounts.id, existing.id))
        .returning();
      return { userId: existing.userId, account: updated };
    }
    if (!refreshToken) throw new MissingRefreshTokenError("Google did not return a refresh token");
    const [user] = await tx
      .insert(users)
      .values({ email: identity.email, name: identity.name })
      .onConflictDoUpdate({ target: users.email, set: { name: identity.name } })
      .returning({ id: users.id });
    const [account] = await tx
      .insert(accounts)
      .values({ userId: user.id, googleSub: identity.sub, refreshTokenEnc: encrypt(refreshToken) })
      .returning();
    return { userId: user.id, account };
  });
}

/** MVP: one Gmail account per user. */
export async function getAccountForUser(db: Db, userId: string): Promise<Account> {
  const [account] = await db.select().from(accounts).where(eq(accounts.userId, userId)).limit(1);
  if (!account) throw new HttpError(404, "account_not_found");
  return account;
}

export async function getUserEmail(db: Db, userId: string): Promise<string> {
  const [row] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) throw new HttpError(404, "account_not_found");
  return row.email;
}

/** Drops a cached access token (account deletion). */
export function forgetAccessToken(accountId: string) {
  tokenCache.delete(accountId);
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export function gmailForAccount(account: Pick<Account, "id" | "refreshTokenEnc">, f: typeof fetch = fetch): GmailClient {
  return new GmailClient(
    async (forceRefresh) => {
      const cached = tokenCache.get(account.id);
      if (!forceRefresh && cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
      const { accessToken, expiresAt } = await refreshAccessToken(decrypt(account.refreshTokenEnc), f);
      tokenCache.set(account.id, { token: accessToken, expiresAt });
      return accessToken;
    },
    { fetch: f },
  );
}
