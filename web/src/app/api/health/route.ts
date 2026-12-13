import { connection } from "next/server";
import { getDbPing } from "@/db";
import { checkHealth } from "@/lib/health";

export async function GET() {
  await connection(); // always run at request time, never prerender
  const report = await checkHealth(getDbPing(), {
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  });
  return Response.json(report, {
    status: report.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
