import "server-only";
import { pacer } from "./google/pace";
import { and, asc, count, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { decrypt, encrypt } from "./crypto";
import { getDb } from "@/db";
import { gmailBudget } from "./google/budget";
import { noteRefusal } from "./sync/cooldown";
import { GmailClient } from "./google/gmail";
import { refreshAccessToken, type GoogleIdentity } from "./google/oauth";
import { HttpError } from "./http";

export class MissingRefreshTokenError extends Error {}
/** The Google account is already connected to a different Evok user. */
export class AccountInUseError extends Error {}
export class TooManyAccountsError extends Error {}

/** Gmail accounts one Evok user can connect (M10). Kept small for the beta's AI budget. */
export const MAX_ACCOUNTS = 3;

/**
 * Creates or updates the user and their Google account after sign-in. With `linkToUserId`
 * (Settings > Add another Gmail account) the Google account is attached to that signed-in
 * user instead of signing in as its own user.
 */
export async function upsertGoogleAccount(
  db: Db,
  identity: GoogleIdentity,
  refreshToken: string | undefined,
  opts: { linkToUserId?: string } = {},
): Promise<{ userId: string; account: Account; added: boolean }> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(accounts).where(eq(accounts.googleSub, identity.sub)).limit(1);
    if (existing) {
      if (opts.linkToUserId && existing.userId !== opts.linkToUserId) throw new AccountInUseError();
      // The user's own name and address follow their first (primary) account only.
      await tx
        .update(users)
        .set({ name: identity.name, email: identity.email })
        .where(and(eq(users.id, existing.userId), eq(users.email, existing.email)));
      const [updated] = await tx
        .update(accounts)
        .set({ email: identity.email, ...(refreshToken ? { refreshTokenEnc: encrypt(refreshToken) } : {}) })
        .where(eq(accounts.id, existing.id))
        .returning();
      return { userId: existing.userId, account: updated, added: false };
    }
    if (!refreshToken) throw new MissingRefreshTokenError("Google did not return a refresh token");
    let userId = opts.linkToUserId;
    if (userId) {
      const [{ n }] = await tx.select({ n: count() }).from(accounts).where(eq(accounts.userId, userId));
      if (n >= MAX_ACCOUNTS) throw new TooManyAccountsError();
    } else {
      const [user] = await tx
        .insert(users)
        .values({ email: identity.email, name: identity.name })
        .onConflictDoUpdate({ target: users.email, set: { name: identity.name } })
        .returning({ id: users.id });
      userId = user.id;
    }
    const [account] = await tx
      .insert(accounts)
      .values({ userId, googleSub: identity.sub, email: identity.email, refreshTokenEnc: encrypt(refreshToken) })
      .returning();
    return { userId, account, added: true };
  });
}

/** Every Gmail account of a user, first connected first. */
export async function listAccounts(db: Db, userId: string): Promise<Account[]> {
  return db.select().from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.createdAt), asc(accounts.id));
}

/** The user's first (primary) Gmail account. */
export async function getAccountForUser(db: Db, userId: string): Promise<Account> {
  const [account] = await listAccounts(db, userId);
  if (!account) throw new HttpError(404, "account_not_found");
  return account;
}

/** One of the user's accounts, or 404. */
export async function getOwnedAccount(db: Db, userId: string, accountId: string): Promise<Account> {
  const [account] = /^[0-9a-f-]{36}$/i.test(accountId)
    ? await db.select().from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.userId, userId))).limit(1)
    : [];
  if (!account) throw new HttpError(404, "account_not_found");
  return account;
}

export async function getUserEmail(db: Db, userId: string): Promise<string> {
  const [row] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) throw new HttpError(404, "account_not_found");
  return row.email;
}

/** Drops a cached access token (account deletion; D120: after new permissions, so the next token has them). */
export function forgetAccessToken(accountId: string) {
  tokenCache.delete(accountId);
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** A Google access token for this account, from the cache unless `forceRefresh` (after a 401). */
export async function accessTokenFor(
  account: Pick<Account, "id" | "refreshTokenEnc">,
  forceRefresh = false,
  f: typeof fetch = fetch,
): Promise<string> {
  const cached = tokenCache.get(account.id);
  if (!forceRefresh && cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const { accessToken, expiresAt } = await refreshAccessToken(decrypt(account.refreshTokenEnc), f);
  tokenCache.set(account.id, { token: accessToken, expiresAt });
  return accessToken;
}

/**
 * `retries`: fewer for screens someone is waiting on, so a busy Gmail answers in a second, not ten.
 * `kind` (D84): background jobs get a smaller share of this inbox's Gmail allowance than screens.
 * The allowance is counted in the database, so it holds across every server; without a database
 * (tests) nothing is counted.
 */
export function gmailForAccount(
  account: Pick<Account, "id" | "refreshTokenEnc" | "userId">,
  f: typeof fetch = fetch,
  retries?: number,
  kind: "screen" | "background" = "screen",
): GmailClient {
  const db = getDb();
  return new GmailClient(
    (forceRefresh) => accessTokenFor(account, forceRefresh, f),
    {
      fetch: f,
      retries,
      budget: db ? gmailBudget(db, account.userId, account.id, kind) : undefined,
      pace: pacer(account.id, { kind }),
      // The minute job keeps its own count of refusals; screens start the cool-down here (D87).
      onRateLimit: db && kind === "screen" ? (err) => noteRefusal(db, account, new Date(), err.retryAt) : undefined,
    },
  );
}
