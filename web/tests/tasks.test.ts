import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { messages, tasks } from "@/db/schema";
import { RANK_SCHEMA } from "@/server/prompts/rank-v1";
import { parseRankOutput, type Ranker, type RankOutput } from "@/server/ranking/ai";
import { rankThread, saveTasks } from "@/server/ranking/rank";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { listTasks, setTaskDone } from "@/server/tasks";
import { dueLabel } from "@/app/tasks";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const { GET: getTasks } = await import("@/app/api/tasks/route");
const { PATCH: patchTask } = await import("@/app/api/tasks/[id]/route");

beforeEach(async () => {
  db = await createTestDb();
});

function ranker(out: Partial<RankOutput>): Ranker {
  return {
    model: "test-model",
    promptVersion: "rank-test",
    rank: vi.fn(async () => ({ category: "action" as const, score: 88, summary: "Sign the contract.", dueDate: null, needsReply: false, ...out })),
  };
}

async function seed(email = "me@example.com", gmailId = "m1", from = "Ada Lovelace <ada@example.com>") {
  const { user, account } = await createUser(db, email);
  const parsed = parseThread({ id: `t-${gmailId}`, messages: [fakeMessage({ id: gmailId, threadId: `t-${gmailId}`, from, subject: "Contract", text: "Please sign the contract by Friday." })] })!;
  const threadId = await upsertThread(db, account.id, parsed);
  const [msg] = await db.select({ id: messages.id }).from(messages).where(eq(messages.gmailMessageId, gmailId));
  return { user, account, parsed, threadId, messageId: msg.id };
}

async function req(path: string, userId: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`http://localhost:3000${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const patch = async (id: string, userId: string | null, body: unknown) =>
  patchTask(await req(`/api/tasks/${id}`, userId, { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "Content-Type": "application/json" } }), {
    params: Promise.resolve({ id }),
  });

describe("AI tasks: model output (D86)", () => {
  const base = { category: "action", score: 90, summary: "x", due_date: null, needs_reply: false };

  it("asks the model for tasks in the schema", () => {
    expect(RANK_SCHEMA.required).toContain("tasks");
  });

  it("keeps well-formed tasks, at most 3, trimmed, with exact dates only", () => {
    const out = parseRankOutput({
      ...base,
      tasks: [
        { title: "  Sign   the contract ", due_date: "2026-12-31", priority: "high" },
        { title: "Pay the invoice", due_date: "Friday", priority: "normal" },
        { title: "", due_date: null, priority: "normal" },
        { title: 42 },
        { title: "x".repeat(200), due_date: "2026-02-30", priority: "urgent!!" },
        { title: "A fourth task", due_date: null, priority: "normal" },
      ],
    })!;
    expect(out.tasks).toHaveLength(3);
    expect(out.tasks![0]).toEqual({ title: "Sign the contract", dueDate: "2026-12-31", priority: "high" });
    expect(out.tasks![1]).toEqual({ title: "Pay the invoice", dueDate: null, priority: "normal" });
    expect(out.tasks![2].title.length).toBeLessThanOrEqual(80);
    expect(out.tasks![2]).toMatchObject({ dueDate: null, priority: "normal" });
  });

  it("gives no tasks for promotions, or when the list is missing or bad", () => {
    expect(parseRankOutput({ ...base, category: "promo", tasks: [{ title: "Buy now", due_date: null, priority: "high" }] })!.tasks).toEqual([]);
    expect(parseRankOutput(base)!.tasks).toEqual([]);
    expect(parseRankOutput({ ...base, tasks: "do it" })!.tasks).toEqual([]);
  });
});

describe("AI tasks: saving (D86)", () => {
  it("stores tasks encrypted when an email is ranked", async () => {
    const { account, parsed, user } = await seed();
    await rankThread(db, account.id, "me@example.com", parsed, ranker({ tasks: [{ title: "Sign the Northstar contract", dueDate: "2026-12-31", priority: "high" }] }));
    const rows = await db.select().from(tasks);
    expect(rows).toHaveLength(1);
    expect(rows[0].titleEnc).not.toContain("Northstar");
    const list = await listTasks(db, user.id);
    expect(list[0]).toMatchObject({ title: "Sign the Northstar contract", dueDate: "2026-12-31", priority: "high", doneAt: null, from: "Ada Lovelace", subject: "Contract" });
  });

  it("makes no tasks from mail ranked by rules (newsletters, promotions)", async () => {
    const { account, parsed } = await seed("me@example.com", "m1", "News <no-reply@shop.example>");
    await rankThread(db, account.id, "me@example.com", parsed, ranker({ tasks: [{ title: "Buy shoes", dueDate: null, priority: "normal" }] }));
    expect(await db.select().from(tasks)).toHaveLength(0);
  });

  it("updates in place on a second save and keeps a ticked task", async () => {
    const { account, messageId, user } = await seed();
    await saveTasks(db, account.id, messageId, [
      { title: "One", dueDate: null, priority: "normal" },
      { title: "Two", dueDate: null, priority: "normal" },
      { title: "Three", dueDate: null, priority: "normal" },
    ]);
    const [three] = (await listTasks(db, user.id)).filter((t) => t.title === "Three");
    await setTaskDone(db, user.id, three.id, true);
    await saveTasks(db, account.id, messageId, [{ title: "One, reworded", dueDate: "2026-12-31", priority: "high" }]);
    const titles = (await listTasks(db, user.id)).map((t) => t.title).sort();
    // "Two" was open and is gone; "Three" was ticked, so it stays.
    expect(titles).toEqual(["One, reworded", "Three"]);
    expect(await db.select().from(tasks)).toHaveLength(2);
  });
});

describe("AI tasks: listing and ticking (D86)", () => {
  it("lists open tasks first, soonest due first; hides ticks older than a day", async () => {
    const { account, messageId, user } = await seed();
    await saveTasks(db, account.id, messageId, [
      { title: "Later", dueDate: "2027-03-01", priority: "normal" },
      { title: "Soon", dueDate: "2027-01-02", priority: "normal" },
      { title: "No date", dueDate: null, priority: "high" },
    ]);
    const all = await listTasks(db, user.id);
    expect(all.map((t) => t.title)).toEqual(["Soon", "Later", "No date"]);
    const soon = all[0];
    await setTaskDone(db, user.id, soon.id, true);
    expect((await listTasks(db, user.id)).map((t) => t.title)).toEqual(["Later", "No date", "Soon"]);
    const twoDays = new Date(Date.now() + 2 * 86_400_000);
    expect((await listTasks(db, user.id, twoDays)).map((t) => t.title)).toEqual(["Later", "No date"]);
    await setTaskDone(db, user.id, soon.id, false);
    expect((await listTasks(db, user.id)).find((t) => t.id === soon.id)!.doneAt).toBeNull();
  });

  it("never shows or ticks another user's tasks", async () => {
    const a = await seed("a@example.com", "ma");
    const b = await seed("b@example.com", "mb");
    await saveTasks(db, a.account.id, a.messageId, [{ title: "A's task", dueDate: null, priority: "normal" }]);
    expect(await listTasks(db, b.user.id)).toEqual([]);
    const [task] = await listTasks(db, a.user.id);
    await expect(setTaskDone(db, b.user.id, task.id, true)).rejects.toMatchObject({ status: 404 });
    expect((await listTasks(db, a.user.id))[0].doneAt).toBeNull();
  });

  it("GET /api/tasks needs a session and returns the user's tasks", async () => {
    const { account, messageId, user } = await seed();
    await saveTasks(db, account.id, messageId, [{ title: "Sign it", dueDate: null, priority: "normal" }]);
    expect((await getTasks(await req("/api/tasks", null))).status).toBe(401);
    const res = await getTasks(await req("/api/tasks", user.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { items: { title: string }[] };
    expect(body.items.map((t) => t.title)).toEqual(["Sign it"]);
  });

  it("PATCH /api/tasks/:id ticks the user's own task and rejects bad input", async () => {
    const a = await seed("a@example.com", "ma");
    const b = await seed("b@example.com", "mb");
    await saveTasks(db, a.account.id, a.messageId, [{ title: "Sign it", dueDate: null, priority: "normal" }]);
    const [task] = await listTasks(db, a.user.id);
    expect((await patch(task.id, null, { done: true })).status).toBe(401);
    expect((await patch(task.id, a.user.id, "not json")).status).toBe(400);
    expect((await patch(task.id, a.user.id, { done: "yes" })).status).toBe(400);
    expect((await patch("not-a-uuid", a.user.id, { done: true })).status).toBe(404);
    expect((await patch(task.id, b.user.id, { done: true })).status).toBe(404);
    const ok = await patch(task.id, a.user.id, { done: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { doneAt: string | null }).doneAt).not.toBeNull();
    // The email itself is untouched: ticking changes only the task.
    const [m] = await db.select({ labels: messages.labels }).from(messages).where(eq(messages.id, a.messageId));
    expect(m.labels).toContain("INBOX");
  });
});

describe("due labels", () => {
  const now = new Date(2026, 11, 29, 15, 0);
  it("says today, tomorrow, overdue, weekday and date", () => {
    expect(dueLabel("2026-12-29", now)).toEqual({ text: "Due today", soon: true });
    expect(dueLabel("2026-12-30", now)).toEqual({ text: "Due tomorrow", soon: true });
    expect(dueLabel("2026-12-20", now).text).toMatch(/^Was due /);
    expect(dueLabel("2026-12-20", now).soon).toBe(true);
    expect(dueLabel("2027-01-02", now).soon).toBe(false);
    expect(dueLabel("2027-02-15", now).text).toMatch(/^Due /);
  });
});
