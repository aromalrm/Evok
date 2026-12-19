import { endAllSessions, SESSION_COOKIE } from "@/server/session";

/**
 * Signs out everywhere (D53): raises the user's session version, so this browser's token and
 * every other device's stop working at once, then clears the cookie. Always answers 204.
 */
export async function POST(request: Request) {
  try {
    await endAllSessions(request);
  } catch (err) {
    console.error("sign-out could not end other sessions", (err as Error)?.name);
  }
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`, "Cache-Control": "no-store" },
  });
}
