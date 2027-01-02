import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { accounts, users } from "@/db/schema";
import { AccountInUseError, forgetAccessToken, getOwnedAccount, gmailForAccount, MissingRefreshTokenError, TooManyAccountsError, upsertGoogleAccount } from "@/server/accounts";
import { appUrl } from "@/server/env";
import { exchangeCode, hasCalendarScope, hasRequiredScopes, verifyIdToken } from "@/server/google/oauth";
import { handle, requireDb } from "@/server/http";
import { pubsubTopic, startWatch } from "@/server/sync/watch";
import { createSessionToken, getSession, SESSION_COOKIE, sessionCookieOptions } from "@/server/session";

const OAUTH_STATE_COOKIE = "evok_oauth_state";
const OAUTH_MODE_COOKIE = "evok_oauth_mode";

export const GET = handle(async (request: NextRequest) => {
  const base = appUrl(request.url);
  // Adding another Gmail account (M10) links it to the user who is already signed in. D120: so does
  // giving one of their accounts calendar access ("calendar:<accountId>"); only its permissions grow.
  const mode = request.cookies.get(OAUTH_MODE_COOKIE)?.value;
  const calendarFor = mode?.startsWith("calendar:") ? mode.slice("calendar:".length) : null;
  const calendar = calendarFor !== null;
  const adding = mode === "add" || calendar;
  // A signed-in person who cancels or hits a snag stays signed in: the inbox shows why, not the
  // sign-in page. Only a lost session goes back to signing in.
  const fail = (code: string) => {
    const where = code === "signed_out" ? "auth_error" : calendar ? "calendar" : adding ? "account_error" : "auth_error";
    const res = NextResponse.redirect(`${base}/?${where}=${code}`);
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

  const session = adding ? await getSession(request) : null;
  if (adding && !session) return fail("signed_out");

  const db = requireDb();
  if (calendar) {
    // Google may come back with another of the person's Google accounts (login_hint is only a
    // hint): that must not add an account or give the permission to the wrong one.
    const target = await getOwnedAccount(db, session!.userId, calendarFor).catch(() => null);
    if (!target || target.googleSub !== identity.sub) return fail("wrong_account");
  }
  let result;
  try {
    result = await upsertGoogleAccount(db, identity, tokens.refresh_token, { linkToUserId: session?.userId });
  } catch (err) {
    if (err instanceof MissingRefreshTokenError) return fail("no_refresh_token");
    if (err instanceof AccountInUseError) return fail("account_in_use");
    if (err instanceof TooManyAccountsError) return fail("too_many_accounts");
    throw err;
  }

  if (calendar) {
    // D120: the cached access token predates the new permission; the next one carries it. The
    // account already syncs, so no new Gmail watch or history (they cost Gmail quota).
    forgetAccessToken(result.account.id);
    const res = NextResponse.redirect(`${base}/?calendar=${hasCalendarScope(tokens.scope) ? "connected" : "denied"}`);
    res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
    res.cookies.delete({ name: OAUTH_MODE_COOKIE, path: "/api/auth/google" });
    return res;
  }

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

  const res = NextResponse.redirect(adding ? `${base}/?account_added=1` : `${base}/`);
  if (!adding) {
    // The token carries the user's current session version, so signing out later ends it (D53).
    const [u] = await db.select({ v: users.sessionVersion }).from(users).where(eq(users.id, result.userId)).limit(1);
    res.cookies.set(SESSION_COOKIE, await createSessionToken(result.userId, new Date(), u?.v ?? 0), sessionCookieOptions(base.startsWith("https://")));
  }
  res.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/google" });
  res.cookies.delete({ name: OAUTH_MODE_COOKIE, path: "/api/auth/google" });
  return res;
});
