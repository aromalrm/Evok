import "server-only";
import { and, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, actions, messages, tasks, threads, type Account } from "@/db/schema";
import { GoogleApiError, isGmailRateLimit } from "./google/fetch";
import type { GmailClient, GmailThread } from "./google/gmail";
import { historyNumber } from "./sync/parse";
import { HttpError } from "./http";

export const LATER_LABEL = "Later";
export const MAX_SNOOZE_DAYS = 366;

export type ActionType = "done" | "later" | "undo";
export type ActionInput = {
  clientActionId: string;
  threadId: string;
  type: ActionType;
  snoozeUntil?: Date;
};
export type ActionResult = {
  clientActionId: string;
  status: "applied";
  thread: { id: string; state: "inbox" | "done" | "later"; snoozeUntil: string | null };
};

const labelCache = new Map<string, string>();

/** Finds the user's "Later" label, creating it the first time. */
export async function laterLabelId(gmail: GmailClient, accountId: string): Promise<string> {
  const cached = labelCache.get(accountId);
  if (cached) return cached;
  const find = async () =>
    (await gmail.listLabels()).find((l) => l.name.toLowerCase() === LATER_LABEL.toLowerCase())?.id;
  let id = await find();
  if (!id) {
    try {
      id = (await gmail.createLabel(LATER_LABEL)).id;
    } catch (err) {
      // 409: created concurrently by another request; look it up again.
      if (!(err instanceof GoogleApiError && err.status === 409)) throw err;
      id = await find();
    }
  }
  if (!id) throw new Error("Could not find or create the Later label");
  labelCache.set(accountId, id);
  return id;
}

/** Test hook: forget cached label ids. */
export function clearLabelCache() {
  labelCache.clear();
}

/**
 * Applies done / later / undo to a thread in Gmail, then in the database.
 * Idempotent by clientActionId: repeating an applied action changes nothing.
 */
export async function applyAction(
  db: Db,
  userId: string,
  input: ActionInput,
  gmailFor: (account: Account) => GmailClient,
  now = new Date(),
  /** D128: the server's own retry: do nothing if a newer action on the thread exists. */
  opts: { onlyIfLatest?: boolean } = {},
): Promise<ActionResult> {
  const [row] = await db
    .select({ thread: threads, account: accounts })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(and(eq(threads.id, input.threadId), eq(accounts.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "thread_not_found");
  const { thread, account } = row;

  const result = (state: typeof thread.state, snoozeUntil: Date | null): ActionResult => ({
    clientActionId: input.clientActionId,
    status: "applied",
    thread: { id: thread.id, state, snoozeUntil: snoozeUntil?.toISOString() ?? null },
  });

  const [existing] = await db.select().from(actions).where(eq(actions.clientActionId, input.clientActionId)).limit(1);
  if (existing) {
    if (existing.threadId !== thread.id || existing.type !== input.type) throw new HttpError(409, "client_action_id_reused");
    if (existing.status === "applied") return result(thread.state, thread.snoozeUntil);
  }

  // Later without a date (D59) stays in Later until the user moves it; with a date it comes back then.
  if (input.type === "later" && input.snoozeUntil !== undefined) {
    const max = now.getTime() + MAX_SNOOZE_DAYS * 86_400_000;
    const at = input.snoozeUntil.getTime();
    if (Number.isNaN(at) || at <= now.getTime() || at > max) {
      throw new HttpError(400, "invalid_snooze_until");
    }
  }

  if (!existing) {
    await db
      .insert(actions)
      .values({ threadId: thread.id, type: input.type, clientActionId: input.clientActionId })
      .onConflictDoNothing({ target: actions.clientActionId });
  }

  if (opts.onlyIfLatest && existing) {
    const [newer] = await db
      .select({ id: actions.id })
      .from(actions)
      .where(and(eq(actions.threadId, thread.id), sql`${actions.createdAt} > ${existing.createdAt}`))
      .limit(1);
    if (newer) return result(thread.state, thread.snoozeUntil);
  }

  const gmail = gmailFor(account);
  let state: typeof thread.state;
  let snoozeUntil: Date | null = null;
  // D128: Gmail answers a label change with the thread as it now is: its version and each
  // message's labels. Both are stored, so no older copy (a sync that was mid-read) can undo it.
  let after: GmailThread | null = null;
  let gone = false;
  try {
    if (input.type === "done") {
      const remove = ["INBOX"];
      if (thread.state === "later") remove.push(await laterLabelId(gmail, account.id));
      after = await gmail.modifyThread(thread.gmailThreadId, { removeLabelIds: remove });
      state = "done";
    } else if (input.type === "later") {
      after = await gmail.modifyThread(thread.gmailThreadId, {
        addLabelIds: [await laterLabelId(gmail, account.id)],
        removeLabelIds: ["INBOX"],
      });
      state = "later";
      snoozeUntil = input.snoozeUntil ?? null;
    } else {
      const remove = thread.state === "later" ? [await laterLabelId(gmail, account.id)] : [];
      after = await gmail.modifyThread(thread.gmailThreadId, { addLabelIds: ["INBOX"], removeLabelIds: remove });
      state = "inbox";
    }
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 404) {
      state = "done"; // deleted in Gmail: nothing left to triage
      gone = true;
    } else {
      await db.update(actions).set({ status: "failed" }).where(eq(actions.clientActionId, input.clientActionId));
      // D87: "too many requests" goes back as 429 with a wait, so the phone slows down.
      if (err instanceof GoogleApiError && !isGmailRateLimit(err)) throw new HttpError(502, "gmail_error");
      throw err;
    }
  }

  const version = historyNumber(after?.historyId);
  const labelled = (after?.messages ?? []).filter((m) => m.labelIds);
  await db.transaction(async (tx) => {
    await tx
      .update(threads)
      .set({ state, snoozeUntil, ...(version ? { gmailHistoryId: sql`greatest(${threads.gmailHistoryId}, ${version})` } : {}) })
      .where(eq(threads.id, thread.id));
    // Stored labels follow Gmail's: left with INBOX, one later label change on a message would
    // recompute the thread as back in the inbox.
    if (labelled.length) {
      const byId = new Map(labelled.map((m) => [m.id, m.labelIds!]));
      const rows = await tx
        .select({ id: messages.id, gmailId: messages.gmailMessageId })
        .from(messages)
        .where(and(eq(messages.threadId, thread.id), inArray(messages.gmailMessageId, [...byId.keys()])));
      for (const r of rows) await tx.update(messages).set({ labels: byId.get(r.gmailId)! }).where(eq(messages.id, r.id));
    }
    // D128: Done finishes the email, tasks found in it included (the developer picked "Tick them
    // too"). They are ticked at the action's own time, so leaving done (Undo, back to the inbox,
    // To-do) unticks exactly those, never one ticked by hand.
    const [self] = await tx.select({ createdAt: actions.createdAt }).from(actions).where(eq(actions.clientActionId, input.clientActionId));
    const inThread = tx.select({ id: messages.id }).from(messages).where(eq(messages.threadId, thread.id));
    if (input.type === "done" && self) {
      await tx.update(tasks).set({ doneAt: self.createdAt }).where(and(inArray(tasks.messageId, inThread), isNull(tasks.doneAt)));
    } else if (thread.state === "done" && self && !gone) {
      const [lastDone] = await tx
        .select({ createdAt: actions.createdAt })
        .from(actions)
        .where(and(eq(actions.threadId, thread.id), eq(actions.type, "done"), eq(actions.status, "applied"), lt(actions.createdAt, self.createdAt), ne(actions.clientActionId, input.clientActionId)))
        .orderBy(desc(actions.createdAt))
        .limit(1);
      // Only while that Done is still why the thread is done: no new mail came in since (which
      // brought it back, then it was archived some other way).
      if (lastDone && thread.lastMessageAt <= lastDone.createdAt) {
        await tx.update(tasks).set({ doneAt: null }).where(and(inArray(tasks.messageId, inThread), eq(tasks.doneAt, lastDone.createdAt)));
      }
    }
    await tx.update(actions).set({ status: "applied" }).where(eq(actions.clientActionId, input.clientActionId));
  });
  return result(state, snoozeUntil);
}

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates the JSON body of POST /api/actions. */
export function parseActionInput(body: unknown): ActionInput {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.clientActionId !== "string" || !CLIENT_ID_RE.test(b.clientActionId)) throw new HttpError(400, "invalid_client_action_id");
  if (typeof b.threadId !== "string" || !UUID_RE.test(b.threadId)) throw new HttpError(400, "invalid_thread_id");
  if (b.type !== "done" && b.type !== "later" && b.type !== "undo") throw new HttpError(400, "invalid_type");
  let snoozeUntil: Date | undefined;
  if (b.type === "later" && b.snoozeUntil != null) {
    if (typeof b.snoozeUntil !== "string") throw new HttpError(400, "invalid_snooze_until");
    snoozeUntil = new Date(b.snoozeUntil);
  }
  return { clientActionId: b.clientActionId, threadId: b.threadId, type: b.type, snoozeUntil };
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export const MAX_BULK = 100;
const BATCH_ID_RE = /^[A-Za-z0-9-]{8,60}$/;

export type BulkInput = { batchId: string; threadIds: string[] };

/** Body of POST /api/actions/bulk: { batchId, threadIds: uuid[] (1..100) }. */
export function parseBulkInput(body: unknown): BulkInput {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.batchId !== "string" || !BATCH_ID_RE.test(b.batchId)) throw new HttpError(400, "invalid_batch_id");
  if (!Array.isArray(b.threadIds) || b.threadIds.length === 0 || b.threadIds.length > MAX_BULK) {
    throw new HttpError(400, "invalid_thread_ids");
  }
  if (!b.threadIds.every((id) => typeof id === "string" && UUID_RE.test(id))) throw new HttpError(400, "invalid_thread_ids");
  return { batchId: b.batchId, threadIds: [...new Set(b.threadIds as string[])] };
}

/**
 * Marks many threads done ("Clear all low priority"). Each thread gets the action id
 * `${batchId}_${threadId}`, so retrying a batch never applies anything twice.
 */
export async function applyBulkDone(
  db: Db,
  userId: string,
  input: BulkInput,
  gmailFor: (account: Account) => GmailClient,
  now = new Date(),
) {
  const applied: string[] = [];
  const notFound: string[] = [];
  const failed: string[] = [];
  let i = 0;
  const worker = async () => {
    while (i < input.threadIds.length) {
      const threadId = input.threadIds[i++];
      try {
        await applyAction(db, userId, { clientActionId: `${input.batchId}_${threadId}`, threadId, type: "done" }, gmailFor, now);
        applied.push(threadId);
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 409)) notFound.push(threadId);
        else if (err instanceof HttpError && err.status === 502) failed.push(threadId);
        else throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, input.threadIds.length) }, worker));
  return { batchId: input.batchId, applied, notFound, failed };
}
