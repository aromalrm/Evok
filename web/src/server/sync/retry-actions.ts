import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, type Account } from "@/db/schema";
import { applyAction, type ActionType } from "../actions";
import type { GmailClient } from "../google/gmail";

/**
 * How far back a refused swipe is still carried out. A day covers a Gmail quota day; an older one
 * may no longer be what the person wants (they may have seen the email again and left it).
 */
export const RETRY_WINDOW_MS = 24 * 3_600_000;
/** An action still "pending" this long was cut off mid-way (its request timed out). */
const STALLED_MS = 5 * 60_000;

/**
 * D128: a Done (or a To-do move) Gmail refused is carried out by the server, not left to the phone.
 * The phone retries too, but only while it is open and keeps its queue: on 29 Dec, with Gmail
 * out of quota, 18 Dones were refused and never sent again, so those emails stayed in the Inbox.
 *
 * Only a thread's latest action is retried (a later swipe wins), only while no new mail has come
 * into the thread since, and with its own clientActionId, so it applies once whoever gets there
 * first. One action per inbox per run, oldest first: an inbox that keeps failing (signed out)
 * can't hold up the others, and costs one Gmail call a minute at most. A later with a date is
 * carried out without it.
 */
export async function retryRefusedActions(
  db: Db,
  gmailFor: (a: Account) => GmailClient,
  now = new Date(),
  opts: { skipAccounts?: string[]; deadline?: number; limit?: number } = {},
): Promise<{ applied: number; failed: number }> {
  const skip = opts.skipAccounts ?? [];
  const since = new Date(now.getTime() - RETRY_WINDOW_MS);
  const stalled = new Date(now.getTime() - STALLED_MS);
  const result = await db.execute(sql`
    select distinct on (t.account_id) a.client_action_id, a.thread_id, a.type, u.user_id
    from actions a
    join threads t on t.id = a.thread_id
    join ${accounts} u on u.id = t.account_id
    where (a.status = 'failed' or (a.status = 'pending' and a.created_at < ${stalled.toISOString()}))
      and a.type in ('done', 'later', 'undo')
      and a.created_at > ${since.toISOString()}
      and t.last_message_at <= a.created_at
      and not exists (select 1 from actions x where x.thread_id = a.thread_id and x.created_at > a.created_at)
      ${skip.length ? sql`and t.account_id not in (${sql.join(skip.map((s) => sql`${s}`), sql`, `)})` : sql``}
    order by t.account_id, a.created_at
    limit ${opts.limit ?? 50}
  `);
  // postgres.js answers with the rows, PGlite (tests) with { rows }.
  type Row = { client_action_id: string; thread_id: string; type: ActionType; user_id: string };
  const rows = (Array.isArray(result) ? result : ((result as { rows?: Row[] }).rows ?? [])) as Row[];

  let applied = 0;
  let failed = 0;
  for (const row of rows) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    try {
      await applyAction(db, row.user_id, { clientActionId: row.client_action_id, threadId: row.thread_id, type: row.type }, gmailFor, now, { onlyIfLatest: true });
      applied++;
    } catch (err) {
      failed++;
      console.error("action retry failed", (err as Error)?.name);
    }
  }
  return { applied, failed };
}
