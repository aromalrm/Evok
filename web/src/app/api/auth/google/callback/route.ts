import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { accounts, users } from "@/db/schema";
import { AccountInUseError, forgetAccessToken, gmailForAccount, MissingRefreshTokenError, TooManyAccountsError, upsertGoogleAccount } from "@/server/accounts";
import { appUrl } from "@/server/env";
import { exchangeCode, hasCalendarScope, hasRequiredScopes, verifyIdToken } from "@/server/google/oauth";
import { handle, requireDb } from "@/server/http";
import { pubsubTopic, startWatch } from "@/server/sync/watch";
import { createSessionToken, getSession, SESSION_COOKIE, sessionCookieOptions } from "@/server/session";

const OAUTH_STATE_COOKIE = "evok_oauth_state";
const OAUTH_MODE_COOKIE = "evok_oauth_mode";

export const GET = handle(async (request: NextRequest) => {
  const base = appUrl(request.url);
  const fail = (code: string) => {
    const res = NextResponse.redirect(`${base}/?auth_error=${code}`);
    res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
    res.cookies.delete({ name: OAUTH_MODE_COOKIE, path: "/api/auth/google" });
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

  // Adding another Gmail account (M10) links it to the user who is already signed in. D120: so does
  // giving an account calendar access (same user, same account; only its permissions grow).
  const mode = request.cookies.get(OAUTH_MODE_COOKIE)?.value;
  const calendar = mode === "calendar";
  const adding = mode === "add" || calendar;
  const session = adding ? await getSession(request) : null;
  if (adding && !session) return fail("signed_out");

  const db = requireDb();
  let result;
  try {
    result = await upsertGoogleAccount(db, identity, tokens.refresh_token, { linkToUserId: session?.userId });
  } catch (err) {
    if (err instanceof MissingRefreshTokenError) return fail("no_refresh_token");
    if (err instanceof AccountInUseError) return fail("account_in_use");
    if (err instanceof TooManyAccountsError) return fail("too_many_accounts");
    throw err;
  }

  // D120: the cached access token predates the new permission; the next one carries it.
  if (calendar) forgetAccessToken(result.account.id);

  // PRD sync step 1: start the Gmail watch and save historyId before the backfill, so
  // incremental sync misses nothing. A watch failure must not block sign-in: polling covers it.
  const gmail = gmailForAccount(result.account);
  let historyId = result.account.historyId;
  const topic = pubsubTopic();
  if (topic) {
    try {
      const watch = await startWatch(db, result.account, gmail, topic);
      historyId ??= watch.historyId;
    } catch (err) {
      console.error("watch failed at sign-in", (err as Error)?.name);
    }
  }
  if (!historyId) {
    const profile = await gmail.getProfile();
    await db.update(accounts).set({ historyId: profile.historyId }).where(eq(accounts.id, result.account.id));
  }

  const res = NextResponse.redirect(
    calendar
      ? `${base}/?calendar=${hasCalendarScope(tokens.scope) ? "connected" : "denied"}`
      : adding
        ? `${base}/?account_added=1`
        : `${base}/`,
  );
  if (!adding) {
    // The token carries the user's current session version, so signing out later ends it (D53).
    const [u] = await db.select({ v: users.sessionVersion }).from(users).where(eq(users.id, result.userId)).limit(1);
    res.cookies.set(SESSION_COOKIE, await createSessionToken(result.userId, new Date(), u?.v ?? 0), sessionCookieOptions(base.startsWith("https://")));
  }
  res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
  res.cookies.delete({ name: OAUTH_MODE_COOKIE, path: "/api/auth/google" });
  return res;
});
