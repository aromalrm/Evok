import type { NextRequest } from "next/server";
import { FEED_CATEGORIES, getFeed, type FeedCategory } from "@/server/feed";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

export const GET = handle(async (request: NextRequest) => {
  const session = await requireSession(request);
  const cursor = request.nextUrl.searchParams.get("cursor");
  if (cursor && cursor.length > 200) throw new HttpError(400, "invalid_cursor");
  const raw = request.nextUrl.searchParams.get("category");
  if (raw && !(FEED_CATEGORIES as readonly string[]).includes(raw)) throw new HttpError(400, "invalid_category");
  const page = await getFeed(requireDb(), session.userId, cursor || null, 30, (raw as FeedCategory | null) || null);
  return Response.json(page, { headers: { "Cache-Control": "no-store" } });
});
