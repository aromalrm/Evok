import "server-only";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, tasks, threads } from "@/db/schema";
import type { TaskItem } from "@/lib/feed-types";
import { isUuid } from "./actions";
import { decrypt } from "./crypto";
import { HttpError } from "./http";
import { parseAddress } from "./sync/parse";

export type { TaskItem };

/** Ticked tasks stay listed (faded) this long, so a tick can be undone. */
export const DONE_VISIBLE_MS = 24 * 3_600_000;
const MAX_LISTED = 200;

/** Open tasks first: those due soonest, then high priority, then newest. */
export async function listTasks(db: Db, userId: string, now = new Date()): Promise<TaskItem[]> {
  const mine = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, userId));
  const rows = await db
    .select({
      id: tasks.id,
      titleEnc: tasks.titleEnc,
      dueDate: tasks.dueDate,
      priority: tasks.priority,
      doneAt: tasks.doneAt,
      accountId: tasks.accountId,
      threadId: messages.threadId,
      from: messages.from,
      subject: threads.subject,
      sentAt: messages.sentAt,
    })
    .from(tasks)
    .innerJoin(messages, eq(messages.id, tasks.messageId))
    .innerJoin(threads, eq(threads.id, messages.threadId))
    .where(and(inArray(tasks.accountId, mine), or(isNull(tasks.doneAt), gt(tasks.doneAt, new Date(now.getTime() - DONE_VISIBLE_MS)))))
    .orderBy(
      sql`${tasks.doneAt} is not null`,
      sql`${tasks.dueDate} asc nulls last`,
      sql`${tasks.priority} = 'high' desc`,
      desc(messages.sentAt),
      tasks.position,
    )
    .limit(MAX_LISTED);
  return rows.map((r) => {
    const from = parseAddress(r.from);
    return {
      id: r.id,
      title: decrypt(r.titleEnc),
      dueDate: r.dueDate,
      priority: r.priority === "high" ? "high" : "normal",
      doneAt: r.doneAt?.toISOString() ?? null,
      threadId: r.threadId,
      accountId: r.accountId,
      from: from.name ?? from.email,
      fromEmail: from.email,
      subject: r.subject,
      sentAt: r.sentAt.toISOString(),
    };
  });
}

/** Ticks a task (or unticks it). Only the user's own tasks; anything else is 404. */
export async function setTaskDone(db: Db, userId: string, id: string, done: boolean, now = new Date()): Promise<{ id: string; doneAt: string | null }> {
  if (!isUuid(id)) throw new HttpError(404, "task_not_found");
  const mine = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, userId));
  const [row] = await db
    .update(tasks)
    .set({ doneAt: done ? now : null })
    .where(and(eq(tasks.id, id), inArray(tasks.accountId, mine)))
    .returning({ id: tasks.id, doneAt: tasks.doneAt });
  if (!row) throw new HttpError(404, "task_not_found");
  return { id: row.id, doneAt: row.doneAt?.toISOString() ?? null };
}

export function parseDoneBody(body: unknown): boolean {
  if (!body || typeof body !== "object" || typeof (body as { done?: unknown }).done !== "boolean") throw new HttpError(400, "invalid_body");
  return (body as { done: boolean }).done;
}
