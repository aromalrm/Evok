import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { accounts } from "@/db/schema";
import { gmailForAccount, MissingRefreshTokenError, upsertGoogleAccount } from "@/server/accounts";
import { appUrl } from "@/server/env";
import { exchangeCode, hasRequiredScopes, verifyIdToken } from "@/server/google/oauth";
import { handle, requireDb } from "@/server/http";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/server/session";

const OAUTH_STATE_COOKIE = "evok_oauth_state";

export const GET = handle(async (request: NextRequest) => {
  const base = appUrl(request.url);
  const fail = (code: string) => {
    const res = NextResponse.redirect(`${base}/?auth_error=${code}`);
    res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
    return res;
  };

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return fail("denied");
  const code = params.get("code");
  const state = params.get("state");
  const expected = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!code || !state || !expected || state !== expected) return fail("state_mismatch");

  const tokens = await exchangeCode(code, `${base}/api/auth/google/callback`);
  if (!hasRequiredScopes(tokens.scope)) return fail("missing_scope");
  if (!tokens.id_token) return fail("no_id_token");
  const identity = await verifyIdToken(tokens.id_token);

  const db = requireDb();
  let result;
  try {
    result = await upsertGoogleAccount(db, identity, tokens.refresh_token);
  } catch (err) {
    if (err instanceof MissingRefreshTokenError) return fail("no_refresh_token");
    throw err;
  }

  // Save the mailbox's historyId before backfilling so incremental sync (M3) misses nothing.
  if (!result.account.historyId) {
    const profile = await gmailForAccount(result.account).getProfile();
    await db.update(accounts).set({ historyId: profile.historyId }).where(eq(accounts.id, result.account.id));
  }

  const res = NextResponse.redirect(`${base}/`);
  res.cookies.set(SESSION_COOKIE, await createSessionToken(result.userId), sessionCookieOptions(base.startsWith("https://")));
  res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
  return res;
});
