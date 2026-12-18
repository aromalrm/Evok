import "server-only";
import { after } from "next/server";

/**
 * Runs `task` after the response is sent (Next.js `after`), so the caller can answer at once.
 * `after` is best-effort and never retried, so only use it where something else catches up
 * (the Gmail webhook: the every-minute poll). Outside a request (tests, scripts) the task simply
 * runs before this returns. Errors are caught and logged by name only, never with content.
 */
export async function inBackground(label: string, task: () => Promise<unknown>): Promise<void> {
  const run = async () => {
    try {
      await task();
    } catch (err) {
      console.error(`evok_alert ${label}`, (err as Error)?.name);
    }
  };
  try {
    after(run);
  } catch {
    await run();
  }
}
