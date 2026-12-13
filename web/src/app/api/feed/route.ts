import type { NextRequest } from "next/server";
import { getFeed } from "@/server/feed";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

export const GET = handle(async (request: NextRequest) => {
  const session = await requireSession(request);
  const cursor = request.nextUrl.searchParams.get("cursor");
  if (cursor && cursor.length > 200) throw new HttpError(400, "invalid_cursor");
  const page = await getFeed(requireDb(), session.userId, cursor || null);
  return Response.json(page, { headers: { "Cache-Control": "no-store" } });
});
