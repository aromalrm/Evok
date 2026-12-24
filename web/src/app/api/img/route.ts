import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { fetchEmailImage, validImageSignature } from "@/server/images";
import { rateLimit } from "@/server/limits";
import { LOGO_CSP } from "@/lib/security-headers";

/**
 * D70: GET /api/img?u=<picture address>&s=<signature> — a picture from one of the user's emails,
 * fetched by Evok so the sender never sees the user's IP address. Only addresses Evok signed for
 * this user when showing the email are fetched, so this is no open proxy.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const params = new URL(request.url).searchParams;
  const u = params.get("u") ?? "";
  const s = params.get("s") ?? "";
  if (!u || !s || !validImageSignature(session.userId, u, s)) throw new HttpError(400, "invalid_image");
  await rateLimit(requireDb(), session.userId, "img");
  const image = await fetchEmailImage(u);
  if (!image) return new Response(null, { status: 404, headers: { "Cache-Control": "private, max-age=3600" } });
  return new Response(image.body as BodyInit, {
    headers: {
      "Content-Type": image.type,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      // next.config sets the same policy for this path: an SVG opened on its own can't run script.
      "Content-Security-Policy": LOGO_CSP,
      "Content-Disposition": "inline; filename=image",
    },
  });
});
