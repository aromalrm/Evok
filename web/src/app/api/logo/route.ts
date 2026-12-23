import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { findLogo } from "@/server/logos";
import { logoDomain } from "@/lib/logo-domain";
import { LOGO_CSP } from "@/lib/security-headers";

/**
 * D68: GET /api/logo?d=notion.so — the company's logo, or 404. Behind the session so it can't be
 * used as an open proxy. Browsers keep the answer for a week (a miss for a day).
 * An SVG is served with a sandbox policy, so opening it directly can't run script on Evok.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const d = new URL(request.url).searchParams.get("d") ?? "";
  if (logoDomain(`x@${d}`) !== d) throw new HttpError(400, "invalid_domain");
  await rateLimit(requireDb(), session.userId, "logo");
  const logo = await findLogo(d);
  if (!logo) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, max-age=86400" } });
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
