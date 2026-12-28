import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { findAppLogo, findLogo } from "@/server/logos";
import { GITHUB_APP, logoDomain } from "@/lib/logo-domain";
import { LOGO_CSP } from "@/lib/security-headers";

/**
 * D68: GET /api/logo?d=notion.so — the company's logo, or 204 (none; an error status made
 * browsers log a console error for every sender without a logo, though the page handles it). D69: ?app=vercel — a GitHub
 * bot's own app logo, for GitHub emails sent under the bot's name. Behind the session so it can't be
 * used as an open proxy. Browsers keep the answer for a week (a miss for a day).
 * An SVG is served with a sandbox policy, so opening it directly can't run script on Evok.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const params = new URL(request.url).searchParams;
  const app = params.get("app");
  const d = params.get("d") ?? "";
  if (app !== null ? !GITHUB_APP.test(app) : logoDomain(`x@${d}`) !== d) throw new HttpError(400, app !== null ? "invalid_app" : "invalid_domain");
  await rateLimit(requireDb(), session.userId, "logo");
  const logo = app !== null ? await findAppLogo(app) : await findLogo(d);
  if (!logo) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "private, max-age=86400" } });
  }
  return new Response(logo.body as BodyInit, {
    headers: {
      "Content-Type": logo.type,
      "Cache-Control": "private, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      // next.config sets the same policy for this path (it would replace this one otherwise).
      "Content-Security-Policy": LOGO_CSP,
      "Content-Disposition": "inline; filename=logo",
    },
  });
});
