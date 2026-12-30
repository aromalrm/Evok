import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db";
import { rateLimits, type Account } from "@/db/schema";
import { ActionQueue, MAX_BUSY_WAIT_MS, sendResultFor, type QueuedAction, type SendResult } from "@/lib/action-queue";
import { clearLabelCache } from "@/server/actions";
import { GmailBudgetError } from "@/server/google/budget";
import { GoogleApiError } from "@/server/google/fetch";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { cooldownBucket, noteRefusal, startCooldown } from "@/server/sync/cooldown";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

// D87: while an inbox cools down, no Gmail call goes out for it from any screen; a refusal seen
// by a screen starts the cool-down; the phone waits as long as the server says.

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const { gmailForAccount } = await import("@/server/accounts");
const { POST: postAction } = await import("@/app/api/actions/route");

let google: ReturnType<typeof fakeGoogle>;
beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const { user, account } = await createUser(db, "me@example.com");
  const mail = [{ id: "g1", messages: [fakeMessage({ id: "m1", threadId: "g1", labels: ["INBOX"] })] }];
  google = fakeGoogle(mail);
  vi.stubGlobal("fetch", google.fetch);
  const threadId = await upsertThread(db, account.id, parseThread(mail[0])!);
  return { user, account, threadId };
}

const gmailCalls = () => google.requests.filter((r) => r.url.includes("gmail.googleapis.com"));
const cooldownRow = async (a: Pick<Account, "id" | "userId">) =>
  (
    await db
      .select()
      .from(rateLimits)
      .where(and(eq(rateLimits.userId, a.userId), eq(rateLimits.bucket, cooldownBucket(a.id))))
  )[0];

async function swipe(userId: string, threadId: string, id = "action-0001") {
  const headers = { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` };
  return postAction(
    new NextRequest("http://localhost:3000/api/actions", { method: "POST", headers, body: JSON.stringify({ clientActionId: id, threadId, type: "done" }) }),
  );
}

/** Gmail answering "too many requests" on every call, with its own retry time. */
function busyGmail(retryAt: Date) {
  const f = vi.fn(async (url: string | URL | Request) =>
    !String(url).includes("gmail.googleapis.com")
      ? Response.json({ access_token: "token", expires_in: 3600 })
      : Response.json(
          { error: { code: 429, message: `User-rate limit exceeded.  Retry after ${retryAt.toISOString()}`, errors: [{ reason: "rateLimitExceeded" }] } },
          { status: 429 },
        ),
  );
  vi.stubGlobal("fetch", f);
  return f;
}

describe("the cool-down gate (D87)", () => {
  it("makes no Gmail call for a swipe while the inbox cools down, and answers 429 with the wait", async () => {
    const { user, account, threadId } = await setup();
    await startCooldown(db, account, new Date(), null); // 2 minutes
    const before = gmailCalls().length;
    const res = await swipe(user.id, threadId);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("gmail_rate_limited");
    const wait = Number(res.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(60);
    expect(wait).toBeLessThanOrEqual(120);
    expect(gmailCalls().length).toBe(before);
  });

  it("gates every Gmail call made for the account, screens and background alike", async () => {
    const { account } = await setup();
    await startCooldown(db, account, new Date(), null);
    for (const kind of ["screen", "background"] as const) {
      await expect(gmailForAccount(account, google.fetch, 0, kind).getProfile()).rejects.toBeInstanceOf(GmailBudgetError);
    }
    expect(gmailCalls()).toHaveLength(0);
  });

  it("lets calls through again once the cool-down ends", async () => {
    const { user, account, threadId } = await setup();
    await db.insert(rateLimits).values({ userId: account.userId, bucket: cooldownBucket(account.id), windowStart: new Date(Date.now() - 1000), count: 3 });
    expect((await swipe(user.id, threadId)).status).toBe(200);
  });
});

describe("a refusal seen by a screen (D87)", () => {
  it("starts the cool-down, uses Gmail's retry time, and reports 429 instead of 502", async () => {
    const { user, account, threadId } = await setup();
    const retryAt = new Date(Date.now() + 20 * 60_000);
    busyGmail(retryAt);
    const res = await swipe(user.id, threadId);
    expect(res.status).toBe(429);
    const wait = Number(res.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(19 * 60);
    expect(wait).toBeLessThanOrEqual(20 * 60);
    const row = await cooldownRow(account);
    expect(row.count).toBe(1);
    expect(new Date(row.windowStart).getTime()).toBeGreaterThanOrEqual(retryAt.getTime() - 1000);
  });

  it("counts refusals that arrive together as one", async () => {
    const { account } = await setup();
    const now = new Date();
    await Promise.all([1, 2, 3].map(() => noteRefusal(db, account, now, null)));
    await noteRefusal(db, account, now, null);
    expect((await cooldownRow(account)).count).toBeLessThanOrEqual(3);
    await noteRefusal(db, account, new Date(now.getTime() + 1000), null);
    // Still cooling, so nothing more is added.
    const strikes = (await cooldownRow(account)).count;
    await noteRefusal(db, account, new Date(now.getTime() + 2000), null);
    expect((await cooldownRow(account)).count).toBe(strikes);
  });

  it("leaves the minute job's own count alone (background calls don't add strikes)", async () => {
    const { account } = await setup();
    busyGmail(new Date(Date.now() + 60_000));
    await expect(gmailForAccount(account, fetch, 0, "background").getProfile()).rejects.toBeInstanceOf(GoogleApiError);
    expect(await db.select().from(rateLimits).where(like(rateLimits.bucket, "gmail_cooldown:%"))).toHaveLength(0);
  });
});

describe("the phone's swipe queue when Gmail is busy (D87)", () => {
  it("reads 429 and its Retry-After as a wait", async () => {
    expect(await sendResultFor(new Response("{}", { status: 429, headers: { "Retry-After": "600" } }))).toEqual({ waitMs: 600_000 });
    expect(await sendResultFor(new Response("{}", { status: 429 }))).toEqual({ waitMs: 60_000 });
  });

  it("waits the server's time (at most 30 minutes) and stops asking for the rest of that pass", async () => {
    let now = 1_000_000;
    const sent: string[] = [];
    const results: SendResult[] = [{ waitMs: 10 * 60_000 }];
    const store: { q: QueuedAction[] } = { q: [] };
    const queue = new ActionQueue(
      { load: () => store.q, save: (q) => (store.q = q) },
      async (a) => {
        sent.push(a.clientActionId);
        return results.shift() ?? "ok";
      },
      () => now,
    );
    queue.enqueue({ clientActionId: "a1", threadId: "t-1", type: "done" }, 0);
    queue.enqueue({ clientActionId: "a2", threadId: "t-2", type: "done" }, 0);
    await queue.flush();
    expect(sent).toEqual(["a1"]); // a2 was not sent into a busy Gmail
    now += 9 * 60_000;
    await queue.flush();
    expect(sent).toEqual(["a1", "a2"]); // a2 goes; a1 still waits
    now += 61_000;
    await queue.flush();
    expect(sent).toEqual(["a1", "a2", "a1"]);
    expect(queue.pending()).toHaveLength(0);

    results.push({ waitMs: 24 * 3_600_000 });
    queue.enqueue({ clientActionId: "a3", threadId: "t-3", type: "done" }, 0);
    await queue.flush();
    expect(queue.pending()[0].nextTryAt - now).toBe(MAX_BUSY_WAIT_MS);
  });
});

describe("Google's error text in the cool-down warning (D91)", () => {
  it("keeps the quota name, removes addresses and odd characters, and caps the length", async () => {
    const { googleDetail } = await import("@/server/google/fetch");
    const body = {
      error: {
        message: "Quota exceeded for quota metric 'Queries' of service 'gmail.googleapis.com' for consumer 'project_number:123' user me@example.com <b>",
        errors: [{ reason: "rateLimitExceeded", domain: "usageLimits" }],
      },
    };
    const d = googleDetail(body);
    expect(d).toContain("[usageLimits] Quota exceeded for quota metric 'Queries'");
    expect(d).toContain("[email]");
    expect(d).not.toContain("example.com");
    expect(d).not.toMatch(/[<>]/);
    expect(googleDetail({ error: { message: "x".repeat(500) } })).toHaveLength(240);
    expect(googleDetail({ error: "invalid_grant" })).toBe("");
  });
});
