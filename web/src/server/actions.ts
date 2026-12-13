import "server-only";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, actions, threads, type Account } from "@/db/schema";
import { GoogleApiError } from "./google/fetch";
import type { GmailClient } from "./google/gmail";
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

  if (input.type === "later") {
    const max = now.getTime() + MAX_SNOOZE_DAYS * 86_400_000;
    const at = input.snoozeUntil?.getTime();
    if (at === undefined || Number.isNaN(at) || at <= now.getTime() || at > max) {
      throw new HttpError(400, "invalid_snooze_until");
    }
  }

  if (!existing) {
    await db
      .insert(actions)
      .values({ threadId: thread.id, type: input.type, clientActionId: input.clientActionId })
      .onConflictDoNothing({ target: actions.clientActionId });
  }

  const gmail = gmailFor(account);
  let state: typeof thread.state;
  let snoozeUntil: Date | null = null;
  try {
    if (input.type === "done") {
      const remove = ["INBOX"];
      if (thread.state === "later") remove.push(await laterLabelId(gmail, account.id));
      await gmail.modifyThread(thread.gmailThreadId, { removeLabelIds: remove });
      state = "done";
    } else if (input.type === "later") {
      await gmail.modifyThread(thread.gmailThreadId, {
        addLabelIds: [await laterLabelId(gmail, account.id)],
        removeLabelIds: ["INBOX"],
      });
      state = "later";
      snoozeUntil = input.snoozeUntil!;
    } else {
      const remove = thread.state === "later" ? [await laterLabelId(gmail, account.id)] : [];
      await gmail.modifyThread(thread.gmailThreadId, { addLabelIds: ["INBOX"], removeLabelIds: remove });
      state = "inbox";
    }
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 404) {
      state = "done"; // deleted in Gmail: nothing left to triage
    } else {
      await db.update(actions).set({ status: "failed" }).where(eq(actions.clientActionId, input.clientActionId));
      if (err instanceof GoogleApiError) throw new HttpError(502, "gmail_error");
      throw err;
    }
  }

  await db.transaction(async (tx) => {
    await tx.update(threads).set({ state, snoozeUntil }).where(eq(threads.id, thread.id));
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
  if (b.type === "later") {
    if (typeof b.snoozeUntil !== "string") throw new HttpError(400, "invalid_snooze_until");
    snoozeUntil = new Date(b.snoozeUntil);
  }
  return { clientActionId: b.clientActionId, threadId: b.threadId, type: b.type, snoozeUntil };
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
