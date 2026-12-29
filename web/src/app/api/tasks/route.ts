import { handle, requireDb, requireSession } from "@/server/http";
import { listTasks } from "@/server/tasks";

/** D86: the AI's tasks from the user's email, open ones first. */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const items = await listTasks(requireDb(), session.userId);
  return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
});
