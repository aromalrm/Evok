import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getOwnedAccount } from "@/server/accounts";
import { appUrl, ConfigError } from "@/server/env";
import { buildAuthUrl } from "@/server/google/oauth";
import { handle, requireDb } from "@/server/http";
import { getSession } from "@/server/session";

/**
 * Starts Google sign-in. `?mode=add` connects another Gmail account to the signed-in user (M10).
 * D120: `?mode=calendar&accountId=` asks one of the user's accounts for calendar access, so Evok
 * can answer invites; Google is pointed at that account (login_hint).
 */
export const GET = handle(async (request: Request) => {
  const base = appUrl(request.url);
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode");
  const adding = mode === "add";
  const calendar = mode === "calendar";
  const session = adding || calendar ? await getSession(request) : null;
  if ((adding || calendar) && !session) return NextResponse.redirect(`${base}/?auth_error=signed_out`);
  const account = calendar ? await getOwnedAccount(requireDb(), session!.userId, url.searchParams.get("accountId") ?? "") : null;
  const state = randomBytes(24).toString("base64url");
  let authUrl: string;
  try {
    authUrl = buildAuthUrl(`${base}/api/auth/google/callback`, state, { chooseAccount: adding, calendar, loginHint: account?.email });
  } catch (err) {
    if (err instanceof ConfigError) return NextResponse.redirect(`${base}/?auth_error=not_configured`);
    throw err;
  }
  const res = NextResponse.redirect(authUrl);
  const cookie = { httpOnly: true, secure: base.startsWith("https://"), sameSite: "lax" as const, path: "/api/auth/google", maxAge: 600 };
  res.cookies.set("evok_oauth_state", state, cookie);
  // D120: the calendar trip remembers which account asked, so the callback can insist on it.
  if (adding || calendar) res.cookies.set("evok_oauth_mode", adding ? "add" : `calendar:${account!.id}`, cookie);
  else res.cookies.delete({ name: "evok_oauth_mode", path: "/api/auth/google" });
  return res;
});
