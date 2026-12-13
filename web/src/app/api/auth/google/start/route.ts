import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { appUrl, ConfigError } from "@/server/env";
import { buildAuthUrl } from "@/server/google/oauth";
import { handle } from "@/server/http";


export const GET = handle(async (request: Request) => {
  const base = appUrl(request.url);
  const state = randomBytes(24).toString("base64url");
  let authUrl: string;
  try {
    authUrl = buildAuthUrl(`${base}/api/auth/google/callback`, state);
  } catch (err) {
    if (err instanceof ConfigError) return NextResponse.redirect(`${base}/?auth_error=not_configured`);
    throw err;
  }
  const res = NextResponse.redirect(authUrl);
  res.cookies.set("evok_oauth_state", state, {
    httpOnly: true,
    secure: base.startsWith("https://"),
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 600,
  });
  return res;
});
