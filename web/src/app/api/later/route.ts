import { getLaterList } from "@/server/feed";
import { handle, requireDb, requireSession } from "@/server/http";

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const items = await getLaterList(requireDb(), session.userId);
  return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
});
