import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, actions, threads } from "@/db/schema";
import { clearLabelCache } from "@/server/actions";
import { rankerFromEnv } from "@/server/ranking/ai";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";
import { responseReply, withOpenAI } from "./helpers/openai";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const { POST: postRank } = await import("@/app/api/threads/[id]/rank/route");
const { POST: postBulk } = await import("@/app/api/actions/bulk/route");
const { GET: getFeed } = await import("@/app/api/feed/route");
const { POST: postBackfill } = await import("@/app/api/sync/backfill/route");
const { GET: tick } = await import("@/app/api/cron/tick/route");

const BASE = "http://localhost:3000";

async function req(path: string, userId: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const ranked = { category: "action", score: 88, summary: "Sign the contract by Friday.", due_date: "2026-12-04", needs_reply: false };

beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
  process.env.CRON_SECRET = "cron-secret-for-tests-123";
  delete process.env.OPENAI_API_KEY;
  delete process.env.GMAIL_PUBSUB_TOPIC;
});
afterEach(() => vi.unstubAllGlobals());

async function seedThreads(email: string, n: number) {
  const { user, account } = await createUser(db, email);
  const mail = Array.from({ length: n }, (_, i) => ({ id: `${email}-g${i}`, messages: [fakeMessage({ id: `${email}-m${i}`, threadId: `${email}-g${i}` })] }));
  const google = fakeGoogle(mail);
  vi.stubGlobal("fetch", google.fetch);
  const ids = [];
  for (const t of mail) ids.push(await upsertThread(db, account.id, parseThread(t)!));
  return { user, account, ids, google, mail };
}

describe("OpenAI ranker", () => {
  it("is off without OPENAI_API_KEY", () => {
    expect(rankerFromEnv()).toBeNull();
  });

  it("calls the fast model with no tools, strict JSON and no storage, and validates the reply", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const ai = withOpenAI(fakeGoogle([]).fetch, () => responseReply(ranked));
    vi.stubGlobal("fetch", ai.fetch);
    const ranker = rankerFromEnv()!;
    const out = await ranker.rank({
      userEmail: "me@example.com", from: "a@example.com", to: "me@example.com", cc: null, subject: "Contract",
      sentAt: new Date("2026-12-01T10:00:00Z"), body: "Please sign.", messageCount: 1, userRepliedInThread: false,
    });
    expect(out).toEqual({ category: "action", score: 88, summary: "Sign the contract by Friday.", dueDate: "2026-12-04", needsReply: false, tasks: [] });
    const call = ai.calls[0];
    const body = call.body as Record<string, unknown>;
    expect(call.path).toBe("/v1/responses");
    expect(call.headers.get("authorization")).toBe("Bearer sk-test");
    expect(body.model).toBe("gpt-6-luna");
    expect(body.tools).toBeUndefined();
    expect(body.store).toBe(false);
    expect(body.reasoning).toEqual({ effort: "low" });
    expect(body.text).toMatchObject({ format: { type: "json_schema", name: "rank", strict: true } });
    expect(String(body.input)).toContain("<email>");
  });

  it("returns null on a refusal, a cut-off reply or invalid JSON; throws on an HTTP error", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    let reply: unknown = responseReply(null, { refusal: true });
    vi.stubGlobal("fetch", withOpenAI(fakeGoogle([]).fetch, () => reply).fetch);
    const input = { userEmail: "me@example.com", from: null, to: null, cc: null, subject: null, sentAt: new Date(), body: "", messageCount: 1, userRepliedInThread: false };
    expect(await rankerFromEnv()!.rank(input)).toBeNull();
    reply = responseReply(ranked, { status: "incomplete" });
    expect(await rankerFromEnv()!.rank(input)).toBeNull();
    reply = responseReply({ category: "nope" });
    expect(await rankerFromEnv()!.rank(input)).toBeNull();
    reply = responseReply("not json");
    expect(await rankerFromEnv()!.rank(input)).toBeNull();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", withOpenAI(fakeGoogle([]).fetch, () => ({ error: { message: "bad key" } }), 401).fetch);
    await expect(rankerFromEnv()!.rank(input)).rejects.toThrow("openai request failed: 401");
    spy.mockRestore();
  });
});

describe("POST /api/threads/{id}/rank", () => {
  it("401 without a session, 400 for a bad score", async () => {
    const { user, ids } = await seedThreads("me@example.com", 1);
    expect((await postRank(await req(`/api/threads/${ids[0]}/rank`, null, { method: "POST", body: "{}" }), ctx(ids[0]))).status).toBe(401);
    for (const score of [101, -1, 2.5, "high", undefined]) {
      const res = await postRank(await req(`/api/threads/${ids[0]}/rank`, user.id, { method: "POST", body: JSON.stringify({ score }) }), ctx(ids[0]));
      expect(res.status).toBe(400);
    }
    expect((await postRank(await req(`/api/threads/${ids[0]}/rank`, user.id, { method: "POST", body: "not json" }), ctx(ids[0]))).status).toBe(400);
  });

  it("stores the correction, which reorders the feed; 404 for another user's thread", async () => {
    const { user, ids } = await seedThreads("me@example.com", 3);
    const res = await postRank(await req(`/api/threads/${ids[0]}/rank`, user.id, { method: "POST", body: JSON.stringify({ score: 99 }) }), ctx(ids[0]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ threadId: ids[0], score: 99 });
    const feed = await (await getFeed(await req("/api/feed", user.id))).json();
    expect(feed.items[0]).toMatchObject({ id: ids[0], rank: { score: 99, corrected: true } });

    const { user: other } = await createUser(db, "other@example.com");
    const denied = await postRank(await req(`/api/threads/${ids[0]}/rank`, other.id, { method: "POST", body: JSON.stringify({ score: 1 }) }), ctx(ids[0]));
    expect(denied.status).toBe(404);
  });
});

describe("POST /api/actions/bulk", () => {
  const bulk = async (userId: string | null, body: unknown) =>
    postBulk(await req("/api/actions/bulk", userId, { method: "POST", body: JSON.stringify(body) }));

  it("401 without a session, 400 for bad input", async () => {
    const { user, ids } = await seedThreads("me@example.com", 1);
    expect((await bulk(null, {})).status).toBe(401);
    expect((await bulk(user.id, { batchId: "short", threadIds: ids })).status).toBe(400);
    expect((await bulk(user.id, { batchId: "batch-12345", threadIds: [] })).status).toBe(400);
    expect((await bulk(user.id, { batchId: "batch-12345", threadIds: ["x"] })).status).toBe(400);
    expect((await bulk(user.id, { batchId: "batch-12345", threadIds: Array(101).fill(ids[0]) })).status).toBe(400);
  });

  it("archives every listed thread once, and a retry changes nothing", async () => {
    const { user, ids, google, mail } = await seedThreads("me@example.com", 3);
    const res = await bulk(user.id, { batchId: "batch-12345", threadIds: ids.slice(0, 2) });
    expect(res.status).toBe(200);
    expect((await res.json()).applied.sort()).toEqual(ids.slice(0, 2).sort());
    const modifies = () => google.requests.filter((r) => r.url.endsWith("/modify"));
    expect(modifies()).toHaveLength(2);
    expect(mail[0].messages![0].labelIds).not.toContain("INBOX");
    expect(mail[2].messages![0].labelIds).toContain("INBOX");

    expect((await bulk(user.id, { batchId: "batch-12345", threadIds: ids.slice(0, 2) })).status).toBe(200);
    expect(modifies()).toHaveLength(2);
    const rows = await db.select().from(actions);
    expect(rows.map((r) => r.clientActionId).sort()).toEqual(ids.slice(0, 2).map((id) => `batch-12345_${id}`).sort());
    const states = await db.select({ id: threads.id, state: threads.state }).from(threads);
    expect(states.filter((s) => s.state === "done")).toHaveLength(2);
    // Never sends or deletes.
    expect(google.requests.some((r) => /\/(send|trash|delete)/.test(r.url))).toBe(false);
  });

  it("skips another user's threads and reports 502 when Gmail fails", async () => {
    const { ids: mine } = await seedThreads("me@example.com", 1);
    const { user: other, google } = await seedThreads("other@example.com", 1);
    const res = await bulk(other.id, { batchId: "batch-abcdef", threadIds: mine });
    expect(await res.json()).toMatchObject({ applied: [], notFound: mine });
    expect(google.requests.filter((r) => r.url.endsWith("/modify"))).toHaveLength(0);

    const { user, ids, google: g3 } = await seedThreads("third@example.com", 1);
    g3.state.modifyStatus = 500;
    const failed = await bulk(user.id, { batchId: "batch-fail01", threadIds: ids });
    expect(failed.status).toBe(502);
    g3.state.modifyStatus = 200;
    expect((await bulk(user.id, { batchId: "batch-fail01", threadIds: ids })).status).toBe(200);
    const [t] = await db.select().from(threads).where(eq(threads.id, ids[0]));
    expect(t.state).toBe("done");
  });
});

describe("ranking through the routes", () => {
  it("the backfill ranks imported threads when a key is set", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const { user } = await createUser(db, "me@example.com");
    const google = fakeGoogle([{ id: "b1", messages: [fakeMessage({ id: "b1m", threadId: "b1" })] }]);
    const ai = withOpenAI(google.fetch, (c) => (c.path === "/v1/responses" ? responseReply(ranked) : undefined));
    vi.stubGlobal("fetch", ai.fetch);
    const res = await postBackfill(await req("/api/sync/backfill", user.id, { method: "POST", body: "{}" }));
    expect(res.status).toBe(200);
    expect(ai.calls.filter((c) => c.path === "/v1/responses")).toHaveLength(1);
    const feed = await (await getFeed(await req("/api/feed", user.id))).json();
    expect(feed.items[0].rank).toMatchObject({ score: 88, category: "action", summary: "Sign the contract by Friday.", dueDate: "2026-12-04" });
  });

  it("the tick ranks threads that were imported before the key was set", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const google = fakeGoogle([{ id: "c1", messages: [fakeMessage({ id: "c1m", threadId: "c1" })] }], { history: [{ historyId: "1000" }] });
    vi.stubGlobal("fetch", google.fetch);
    await postBackfill(await req("/api/sync/backfill", user.id, { method: "POST", body: "{}" }));
    expect((await (await getFeed(await req("/api/feed", user.id))).json()).items[0].rank).toBeNull();
    await db.update(accounts).set({ historyId: "1000" }).where(eq(accounts.id, account.id));

    process.env.OPENAI_API_KEY = "sk-test";
    const ai = withOpenAI(google.fetch, (c) => (c.path === "/v1/responses" ? responseReply(ranked) : undefined));
    vi.stubGlobal("fetch", ai.fetch);
    const res = await tick(new Request(`${BASE}/api/cron/tick`, { headers: { authorization: "Bearer cron-secret-for-tests-123" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).ranked).toBe(1);
    expect((await (await getFeed(await req("/api/feed", user.id))).json()).items[0].rank.score).toBe(88);
  });
});
