import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, aiUsage, rateLimits, threads, users } from "@/db/schema";
import { clearLabelCache } from "@/server/actions";
import type { Drafter } from "@/server/drafts/ai";
import { overTokenCap, rateLimit, RATE_LIMITS, recordUsage, secondsUntilReset, usageToday } from "@/server/limits";
import { rankerFromEnv, type Ranker } from "@/server/ranking/ai";
import { rankPending, rankThread } from "@/server/ranking/rank";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { GmailClient } from "@/server/google/gmail";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ getDb: () => db, getDbPing: () => null }));

const drafter = vi.hoisted(() => ({ current: null as Drafter | null }));
vi.mock("@/server/drafts/ai", async (orig) => ({ ...(await orig<typeof import("@/server/drafts/ai")>()), drafterFromEnv: () => drafter.current }));

const { DELETE: deleteAccountRoute } = await import("@/app/api/account/route");
const { POST: postDraft } = await import("@/app/api/drafts/route");
const { POST: postSend } = await import("@/app/api/drafts/[id]/send/route");
const { POST: postTranscribe } = await import("@/app/api/transcribe/route");
const { POST: postAction } = await import("@/app/api/actions/route");
const { POST: postBackfill } = await import("@/app/api/sync/backfill/route");
const { GET: getFeed } = await import("@/app/api/feed/route");
const { GET: getThread } = await import("@/app/api/threads/[id]/route");
const { GET: getMe } = await import("@/app/api/me/route");

const BASE = "http://localhost:3000";
async function req(path: string, userId: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (path: string, userId: string | null, body: unknown) => req(path, userId, { method: "POST", body: JSON.stringify(body) });

function meteredDrafter(text = "Thanks, Thursday works.", usage = { inputTokens: 1200, outputTokens: 80 }) {
  const draft = vi.fn<Drafter["draft"]>(async (_input, meter) => {
    await meter?.(usage);
    return text;
  });
  return { model: "test-drafter", promptVersion: "draft-test", draft };
}

beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
  drafter.current = null;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AI_DAILY_TOKEN_CAP;
  delete process.env.AI_DAILY_AUDIO_SECONDS;
  delete process.env.DEEPGRAM_API_KEY;
});
afterEach(() => vi.unstubAllGlobals());

async function seedThread(email: string, id = "g1") {
  const { user, account } = await createUser(db, email);
  const mail = [{ id: `${email}-${id}`, messages: [fakeMessage({ id: `${email}-${id}-m`, threadId: `${email}-${id}`, to: email, subject: "Contract", text: "Can you sign it?" })] }];
  const google = fakeGoogle(mail);
  vi.stubGlobal("fetch", google.fetch);
  const threadId = await upsertThread(db, account.id, parseThread(mail[0])!);
  return { user, account, threadId, google, mail };
}

describe("rate limits", () => {
  it("allows the window's quota, then 429 with Retry-After; resets after the window", async () => {
    const { user } = await createUser(db, "a@example.com");
    const t0 = new Date("2026-12-14T10:00:00Z");
    for (let i = 0; i < RATE_LIMITS.drafts.limit; i++) await rateLimit(db, user.id, "drafts", t0);
    const err = await rateLimit(db, user.id, "drafts", new Date(t0.getTime() + 15_000)).catch((e) => e);
    expect(err).toMatchObject({ status: 429, code: "rate_limited", retryAfter: 45 });
    await expect(rateLimit(db, user.id, "drafts", new Date(t0.getTime() + 61_000))).resolves.toBeUndefined();
    const [row] = await db.select().from(rateLimits).where(eq(rateLimits.userId, user.id));
    expect(row.count).toBe(1);
  });

  it("counts each user and bucket separately", async () => {
    const a = await createUser(db, "a@example.com");
    const b = await createUser(db, "b@example.com");
    for (let i = 0; i < RATE_LIMITS.drafts.limit; i++) await rateLimit(db, a.user.id, "drafts");
    await expect(rateLimit(db, a.user.id, "drafts")).rejects.toMatchObject({ status: 429 });
    await expect(rateLimit(db, a.user.id, "send")).resolves.toBeUndefined();
    await expect(rateLimit(db, b.user.id, "drafts")).resolves.toBeUndefined();
  });

  it("returns 429 JSON with a Retry-After header from a route", async () => {
    const { user, threadId } = await seedThread("a@example.com");
    drafter.current = meteredDrafter();
    for (let i = 0; i < RATE_LIMITS.drafts.limit; i++) {
      expect((await postDraft(await post("/api/drafts", user.id, { threadId, points: "yes" }))).status).toBe(200);
    }
    const res = await postDraft(await post("/api/drafts", user.id, { threadId, points: "yes" }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ error: "rate_limited" });
    expect(drafter.current.draft).toHaveBeenCalledTimes(RATE_LIMITS.drafts.limit);
  });
});

describe("daily AI cap", () => {
  it("logs tokens per user per day and kind", async () => {
    const { user } = await createUser(db, "a@example.com");
    const day = new Date("2026-12-14T23:00:00Z");
    await recordUsage(db, user.id, "rank", { inputTokens: 900, outputTokens: 100 }, day);
    await recordUsage(db, user.id, "rank", { inputTokens: 900, outputTokens: 100 }, day);
    await recordUsage(db, user.id, "draft", { inputTokens: 3000, outputTokens: 200 }, day);
    await recordUsage(db, user.id, "rank", { inputTokens: 5, outputTokens: 5 }, new Date("2026-12-15T01:00:00Z"));
    const rows = await db.select().from(aiUsage).where(eq(aiUsage.userId, user.id)).orderBy(aiUsage.day, aiUsage.kind);
    expect(rows.map((r) => [r.day, r.kind, r.calls, r.inputTokens, r.outputTokens])).toEqual([
      ["2026-12-14", "draft", 1, 3000, 200],
      ["2026-12-14", "rank", 2, 1800, 200],
      ["2026-12-15", "rank", 1, 5, 5],
    ]);
    expect(await usageToday(db, user.id, day)).toEqual({ tokens: 5200, audioSeconds: 0 });
    expect(secondsUntilReset(day)).toBe(3600);
  });

  it("reads the cap from AI_DAILY_TOKEN_CAP", async () => {
    const { user } = await createUser(db, "a@example.com");
    await recordUsage(db, user.id, "rank", { inputTokens: 600, outputTokens: 0 });
    expect(await overTokenCap(db, user.id)).toBe(false);
    process.env.AI_DAILY_TOKEN_CAP = "500";
    expect(await overTokenCap(db, user.id)).toBe(true);
  });

  it("drafts record usage, then get 429 ai_cap_reached without calling the model", async () => {
    process.env.AI_DAILY_TOKEN_CAP = "2000";
    const { user, threadId } = await seedThread("a@example.com");
    drafter.current = meteredDrafter();
    expect((await postDraft(await post("/api/drafts", user.id, { threadId, points: "yes" }))).status).toBe(200);
    expect((await usageToday(db, user.id)).tokens).toBe(1280);
    expect((await postDraft(await post("/api/drafts", user.id, { threadId, points: "yes" }))).status).toBe(200);
    const res = await postDraft(await post("/api/drafts", user.id, { threadId, points: "yes" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "ai_cap_reached" });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(drafter.current.draft).toHaveBeenCalledTimes(2);
  });

  it("ranking records tokens and leaves threads unranked once over the cap", async () => {
    const { user, account, mail } = await seedThread("a@example.com");
    const rank = vi.fn<Ranker["rank"]>(async (_i, meter) => {
      await meter?.({ inputTokens: 700, outputTokens: 50 });
      return { category: "reply", score: 70, summary: "Asks to sign.", dueDate: null, needsReply: true };
    });
    const ranker: Ranker = { model: "test", promptVersion: "t", rank };
    expect(await rankThread(db, account.id, "a@example.com", parseThread(mail[0])!, ranker)).toBe("ai");
    expect(await usageToday(db, user.id)).toEqual({ tokens: 750, audioSeconds: 0 });

    process.env.AI_DAILY_TOKEN_CAP = "750";
    const second = { id: "a@example.com-g2", messages: [fakeMessage({ id: "a@example.com-g2-m", threadId: "a@example.com-g2", to: "a@example.com", subject: "Invoice", text: "Please pay" })] };
    await upsertThread(db, account.id, parseThread(second)!);
    expect(await rankThread(db, account.id, "a@example.com", parseThread(second)!, ranker)).toBe("capped");
    expect(rank).toHaveBeenCalledTimes(1);
    // The tick skips the account entirely: no Gmail calls, no model calls.
    const gmail = { getThread: vi.fn() } as unknown as GmailClient;
    expect(await rankPending(db, account, "a@example.com", gmail, ranker)).toBe(0);
    expect(gmail.getThread).not.toHaveBeenCalled();
  });

  it("the Claude ranker reports the tokens each call used", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    vi.stubGlobal("fetch", (async () =>
      Response.json({
        id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "text", text: JSON.stringify({ category: "fyi", score: 40, summary: "Hi.", due_date: null, needs_reply: false }) }],
        usage: { input_tokens: 812, output_tokens: 64 },
      })) as typeof fetch);
    const meter = vi.fn();
    const out = await rankerFromEnv()!.rank(
      { userEmail: "a@example.com", from: "b@example.com", to: "a@example.com", cc: null, subject: "Hi", sentAt: new Date(), body: "Hi", messageCount: 1, userRepliedInThread: false },
      meter,
    );
    expect(out?.score).toBe(40);
    expect(meter).toHaveBeenCalledWith({ inputTokens: 812, outputTokens: 64 });
  });

  it("transcription logs audio seconds and stops at AI_DAILY_AUDIO_SECONDS", async () => {
    process.env.DEEPGRAM_API_KEY = "dg-test-key";
    process.env.AI_DAILY_AUDIO_SECONDS = "60";
    const { user } = await createUser(db, "a@example.com");
    let calls = 0;
    vi.stubGlobal("fetch", (async () => {
      calls++;
      return Response.json({ metadata: { duration: 42.2 }, results: { channels: [{ alternatives: [{ transcript: "Yes." }] }] } });
    }) as typeof fetch);
    const audio = async () => {
      const r = new NextRequest(`${BASE}/api/transcribe`, { method: "POST", body: new Uint8Array(500), headers: { "Content-Type": "audio/webm" } });
      r.headers.set("cookie", `${SESSION_COOKIE}=${await createSessionToken(user.id)}`);
      return r;
    };
    expect((await postTranscribe(await audio())).status).toBe(200);
    expect((await postTranscribe(await audio())).status).toBe(200);
    expect((await usageToday(db, user.id)).audioSeconds).toBe(86);
    const res = await postTranscribe(await audio());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "ai_cap_reached" });
    expect(calls).toBe(2);
  });
});

describe("DELETE /api/account", () => {
  const del = (userId: string | null, body: unknown = { confirm: "delete" }) => req("/api/account", userId, { method: "DELETE", body: JSON.stringify(body) });

  it("needs a session and an explicit confirmation", async () => {
    const { user } = await seedThread("a@example.com");
    expect((await deleteAccountRoute(await del(null))).status).toBe(401);
    const res = await deleteAccountRoute(await del(user.id, {}));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "confirmation_required" });
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("stops Gmail push, revokes Google access, erases every row and clears the cookie", async () => {
    const a = await seedThread("a@example.com");
    drafter.current = meteredDrafter();
    expect((await postDraft(await post("/api/drafts", a.user.id, { threadId: a.threadId, points: "yes" }))).status).toBe(200);
    expect((await postAction(await post("/api/actions", a.user.id, { clientActionId: "act-00000001", threadId: a.threadId, type: "done" }))).status).toBe(200);
    const b = await createUser(db, "b@example.com");
    const bThread = await upsertThread(db, b.account.id, parseThread({ id: "b-g1", messages: [fakeMessage({ id: "b-m1", threadId: "b-g1", to: "b@example.com" })] })!);
    await recordUsage(db, b.user.id, "rank", { inputTokens: 1 });

    const res = await deleteAccountRoute(await del(a.user.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, googleRevoked: true });
    expect(res.headers.get("set-cookie")).toMatch(/evok_session=;.*Max-Age=0/);
    expect(a.google.state.stopped).toBe(true);
    expect(a.google.revoked).toEqual(["refresh-a@example.com"]);

    // Nothing of A's is left in any table; B is untouched.
    const counts = await db.execute(sql`
      select (select count(*) from users) u, (select count(*) from accounts) a, (select count(*) from threads) t,
             (select count(*) from messages) m, (select count(*) from actions) ac, (select count(*) from annotations) an,
             (select count(*) from drafts) d, (select count(*) from ai_usage) au, (select count(*) from rate_limits) rl,
             (select count(*) from sender_stats) ss`);
    const row = ((counts as unknown as { rows?: Record<string, unknown>[] }).rows ?? (counts as unknown as Record<string, unknown>[]))[0];
    expect(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]))).toEqual({ u: 1, a: 1, t: 1, m: 1, ac: 0, an: 0, d: 0, au: 1, rl: 0, ss: 0 });
    expect((await db.select().from(accounts))[0].id).toBe(b.account.id);
    expect((await db.select().from(threads))[0].id).toBe(bThread);

    // The old session cookie no longer reaches anything.
    expect((await getMe(await req("/api/me", a.user.id))).status).toBe(401);
    const feed = await getFeed(await req("/api/feed", a.user.id));
    expect(feed.status).toBe(200);
    expect(((await feed.json()) as { items: unknown[] }).items).toEqual([]);
    expect((await deleteAccountRoute(await del(a.user.id))).status).toBe(401);
    expect((await postDraft(await post("/api/drafts", a.user.id, { threadId: a.threadId, points: "x" }))).status).toBe(401);
  });

  it("still erases the data when Google is down, and says access was not revoked", async () => {
    const a = await seedThread("a@example.com");
    a.google.state.revokeStatus = 503;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await deleteAccountRoute(await del(a.user.id));
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, googleRevoked: false });
    expect(await db.select().from(users)).toHaveLength(0);
  });
});

describe("a second test user works end to end", () => {
  /** Two Gmail mailboxes behind one fetch: the access token says whose mailbox a request is for. */
  function twoMailboxes(boxes: Record<string, ReturnType<typeof fakeGoogle>>) {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
        const refresh = new URLSearchParams(String(init?.body)).get("refresh_token")!;
        return Response.json({ access_token: `at:${refresh.replace("refresh-", "")}`, expires_in: 3600, scope: "", token_type: "Bearer" });
      }
      if (url.host === "oauth2.googleapis.com") {
        const token = new URLSearchParams(String(init?.body)).get("token")!;
        return boxes[token.replace("refresh-", "")].fetch(input, init);
      }
      const auth = (init?.headers as Record<string, string>).Authorization;
      return boxes[auth.replace("Bearer at:", "")].fetch(input, init);
    }) as typeof fetch;
  }

  it("imports, triages, replies and deletes each user's own mail only", async () => {
    const emails = ["ada@example.com", "bo@example.com"];
    const boxes: Record<string, ReturnType<typeof fakeGoogle>> = {};
    const people: Record<string, { userId: string }> = {};
    for (const email of emails) {
      const { user } = await createUser(db, email);
      people[email] = { userId: user.id };
      boxes[email] = fakeGoogle(
        [1, 2, 3].map((n) => ({
          id: `${email}-t${n}`,
          messages: [fakeMessage({ id: `${email}-m${n}`, threadId: `${email}-t${n}`, from: `Friend ${n} <friend${n}@example.org>`, to: email, subject: `For ${email} #${n}`, text: `Hello ${n}`, at: new Date(Date.now() - n * 3600_000) })],
        })),
      );
    }
    vi.stubGlobal("fetch", twoMailboxes(boxes));
    drafter.current = meteredDrafter("Sounds good, thanks.");

    const feeds: Record<string, { id: string; subject: string }[]> = {};
    for (const email of emails) {
      const { userId } = people[email];
      let cursor: string | null = null;
      do {
        const res = await postBackfill(await post("/api/sync/backfill", userId, { cursor }));
        expect(res.status).toBe(200);
        cursor = ((await res.json()) as { nextCursor: string | null }).nextCursor;
      } while (cursor);
      const feed = (await (await getFeed(await req("/api/feed", userId))).json()) as { items: { id: string; subject: string }[] };
      expect(feed.items.map((i) => i.subject).sort()).toEqual([1, 2, 3].map((n) => `For ${email} #${n}`));
      feeds[email] = feed.items;
    }

    const [ada, bo] = emails;
    const adaThread = feeds[ada][0].id;
    const boThread = feeds[bo][0].id;

    // Neither user can read, act on or reply to the other's threads.
    expect((await getThread(await req(`/api/threads/${boThread}`, people[ada].userId), ctx(boThread))).status).toBe(404);
    expect((await postAction(await post("/api/actions", people[ada].userId, { clientActionId: "x-00000001", threadId: boThread, type: "done" }))).status).toBe(404);
    expect((await postDraft(await post("/api/drafts", people[ada].userId, { threadId: boThread, points: "hi" }))).status).toBe(404);

    // Each triages and replies in their own mailbox.
    for (const [email, threadId] of [[ada, adaThread], [bo, boThread]] as const) {
      const { userId } = people[email];
      expect((await getThread(await req(`/api/threads/${threadId}`, userId), ctx(threadId))).status).toBe(200);
      const draft = (await (await postDraft(await post("/api/drafts", userId, { threadId, points: "say yes" }))).json()) as { id: string };
      const sent = await postSend(await post(`/api/drafts/${draft.id}/send`, userId, { text: `Yes from ${email}` }), ctx(draft.id));
      expect(sent.status).toBe(200);
      expect(boxes[email].sent).toHaveLength(1);
      expect(boxes[email].sent[0].decoded).toMatch(/^To: .*friend\d@example\.org/m);
      expect((await postAction(await post("/api/actions", userId, { clientActionId: `done-${email.split("@")[0]}-0001`, threadId, type: "done" }))).status).toBe(200);
      const after = (await (await getFeed(await req("/api/feed", userId))).json()) as { items: { id: string }[] };
      expect(after.items.map((i) => i.id)).not.toContain(threadId);
      expect(after.items).toHaveLength(2);
    }
    expect((await usageToday(db, people[ada].userId)).tokens).toBe(1280);
    expect((await usageToday(db, people[bo].userId)).tokens).toBe(1280);

    // Ada deletes her account; Bo carries on.
    const del = await deleteAccountRoute(await req("/api/account", people[ada].userId, { method: "DELETE", body: JSON.stringify({ confirm: "delete" }) }));
    expect(await del.json()).toEqual({ deleted: true, googleRevoked: true });
    expect(boxes[ada].revoked).toEqual([`refresh-${ada}`]);
    expect(boxes[bo].revoked).toEqual([]);
    expect((await getMe(await req("/api/me", people[ada].userId))).status).toBe(401);
    const boFeed = (await (await getFeed(await req("/api/feed", people[bo].userId))).json()) as { items: unknown[] };
    expect(boFeed.items).toHaveLength(2);
    expect((await postAction(await post("/api/actions", people[bo].userId, { clientActionId: "bo-done-0002", threadId: feeds[bo][1].id, type: "done" }))).status).toBe(200);
  });
});
