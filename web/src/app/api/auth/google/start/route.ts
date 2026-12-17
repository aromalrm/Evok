import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { appUrl, ConfigError } from "@/server/env";
import { buildAuthUrl } from "@/server/google/oauth";
import { handle } from "@/server/http";
import { getSession } from "@/server/session";

/** Starts Google sign-in. `?mode=add` connects another Gmail account to the signed-in user (M10). */
export const GET = handle(async (request: Request) => {
  const base = appUrl(request.url);
  const adding = new URL(request.url).searchParams.get("mode") === "add";
  if (adding && !(await getSession(request))) return NextResponse.redirect(`${base}/?auth_error=signed_out`);
  const state = randomBytes(24).toString("base64url");
  let authUrl: string;
  try {
    authUrl = buildAuthUrl(`${base}/api/auth/google/callback`, state, { chooseAccount: adding });
  } catch (err) {
    if (err instanceof ConfigError) return NextResponse.redirect(`${base}/?auth_error=not_configured`);
    throw err;
  }
  const res = NextResponse.redirect(authUrl);
  const cookie = { httpOnly: true, secure: base.startsWith("https://"), sameSite: "lax" as const, path: "/api/auth/google", maxAge: 600 };
  res.cookies.set("evok_oauth_state", state, cookie);
  if (adding) res.cookies.set("evok_oauth_mode", "add", cookie);
  else res.cookies.delete({ name: "evok_oauth_mode", path: "/api/auth/google" });
  return res;
});
