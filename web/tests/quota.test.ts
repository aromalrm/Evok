import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { GMAIL_COST } from "@/server/google/budget";
import type { GmailHistoryRecord } from "@/server/google/gmail";
import { BACKGROUND_UNITS_PER_SECOND, pacer, resetPace, UNITS_PER_SECOND } from "@/server/google/pace";
import { syncAccount } from "@/server/sync/incremental";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => null, getDbPing: () => null }));

// D122: Evok's Gmail quota use, measured on a realistic catch-up.
let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  resetPace();
});

async function account() {
  const { account } = await createUser(db, "me@example.com");
  await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  return (await db.select().from(accounts).where(eq(accounts.id, account.id)))[0];
}

/** Units Gmail charged for the requests the fake received (gmail.googleapis.com quota table). */
function unitsOf(requests: { method: string; url: string }[]): number {
  return requests.reduce((sum, r) => {
    const p = new URL(r.url).pathname;
    if (p.endsWith("/history")) return sum + GMAIL_COST.listHistory;
    if (/\/threads\/[^/]+$/.test(p)) return sum + GMAIL_COST.getThread;
    return sum;
  }, 0);
}

const ref = (id: string, threadId: string, labelIds?: string[], after?: string[]) => ({ message: { id, threadId, ...(after ? { labelIds: after } : {}) }, ...(labelIds ? { labelIds } : {}) });

describe("a catch-up after a long gap (D122)", () => {
  it("applies label changes and skips drafts without Gmail calls: 502 units before, 102 now", async () => {
    const a = await account();
    const stored = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, messages: [fakeMessage({ id: `m${i}`, threadId: `t${i}`, labels: ["INBOX", "UNREAD"] })] }));
    for (const t of stored) await upsertThread(db, a.id, parseThread(t)!);
    const fresh = Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, messages: [fakeMessage({ id: `nm${i}`, threadId: `n${i}`, labels: ["INBOX", "UNREAD"] })] }));
    let id = 101;
    const history: GmailHistoryRecord[] = [
      // Read on the phone: UNREAD removed from all 40.
      ...stored.map((t, i) => ({ id: String(id++), labelsRemoved: [ref(`m${i}`, t.id, ["UNREAD"], ["INBOX"])] })),
      // Archived in Gmail: 15 of them leave the inbox.
      ...stored.slice(0, 15).map((t, i) => ({ id: String(id++), labelsRemoved: [ref(`m${i}`, t.id, ["INBOX"], [])] })),
      // Replies drafted in Gmail: each autosave adds one draft and deletes the last.
      ...stored.slice(0, 20).map((t, i) => ({ id: String(id++), messagesAdded: [ref(`d${i}`, t.id, undefined, ["DRAFT"])], messagesDeleted: [ref(`d${i}x`, t.id, undefined, ["DRAFT"])] })),
      // New mail: the only thing that needs fetching.
      ...fresh.map((t, i) => ({ id: String(id++), messagesAdded: [ref(`nm${i}`, t.id, undefined, ["INBOX", "UNREAD"])] })),
    ];
    const google = fakeGoogle([...stored, ...fresh], { history: [{ historyId: String(id), history }] });
    google.requests.length = 0;
    await syncAccount(db, a, gmailForAccount(a as Account, google.fetch));

    // Before D122 every thread named in the history was fetched: 50 threads x 10 + 2.
    const before = new Set(history.flatMap((r) => [...(r.labelsRemoved ?? []), ...(r.messagesAdded ?? []), ...(r.messagesDeleted ?? [])].map((x) => x.message!.threadId))).size * GMAIL_COST.getThread + GMAIL_COST.listHistory;
    expect(before).toBe(502);
    expect(unitsOf(google.requests)).toBe(102);

    const rows = await db.select({ g: threads.gmailThreadId, state: threads.state }).from(threads);
    const state = new Map(rows.map((r) => [r.g, r.state]));
    expect([...state.values()].filter((s) => s === "done")).toHaveLength(15);
    expect(state.get("t0")).toBe("done");
    expect(state.get("t20")).toBe("inbox");
    expect(state.get("n3")).toBe("inbox");
    const m30 = (await db.select({ labels: messages.labels }).from(messages).where(eq(messages.gmailMessageId, "m30")))[0];
    expect(m30.labels).toEqual(["INBOX"]);
  });

  it("fetches when history can't say what changed, or mail Evok lacks comes back to the inbox", async () => {
    const a = await account();
    const t = { id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1", labels: ["INBOX"] })] };
    await upsertThread(db, a.id, parseThread(t)!);
    const old = { id: "old", messages: [fakeMessage({ id: "o1", threadId: "old", labels: ["INBOX"] })] };
    const google = fakeGoogle([t, old], {
      history: [{ historyId: "300", history: [{ id: "201", labelsAdded: [ref("m1", "t1")] }, { id: "202", labelsAdded: [ref("o1", "old", ["INBOX"])] }] }],
    });
    google.requests.length = 0;
    await syncAccount(db, a, gmailForAccount(a as Account, google.fetch));
    expect(google.requests.filter((r) => /\/threads\//.test(r.url)).map((r) => new URL(r.url).pathname.split("/").pop()).sort()).toEqual(["old", "t1"]);
  });

  it("stops every request for the inbox after Gmail's first refusal", async () => {
    const a = await account();
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, messages: [fakeMessage({ id: `x${i}`, threadId: `n${i}` })] }));
    const google = fakeGoogle(many, { history: [{ historyId: "300", history: many.map((t, i) => ({ id: String(200 + i), messagesAdded: [ref(`x${i}`, t.id)] })) }] });
    let threadCalls = 0;
    const refusing = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/threads/") && ++threadCalls >= 3) {
        return Response.json({ error: { code: 403, status: "PERMISSION_DENIED", message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'", errors: [{ reason: "rateLimitExceeded", domain: "usageLimits" }] } }, { status: 403 });
      }
      return google.fetch(input, init);
    }) as typeof fetch;
    const gmail = gmailForAccount(a as Account, refusing);
    await expect(syncAccount(db, a, gmail)).rejects.toBeTruthy();
    // Five workers were running: at most the ones already in flight reach Google; none after.
    expect(threadCalls).toBeLessThanOrEqual(3 + 4);
    const after = threadCalls;
    await expect(gmail.getThread("n29")).rejects.toBeTruthy();
    expect(threadCalls).toBe(after);
  });
});

describe("catch-up edge cases from review (D122)", () => {
  it("keeps to the batch size even when the history is all deletions, and resumes exactly", async () => {
    const a = await account();
    const stored = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, messages: [fakeMessage({ id: `m${i}`, threadId: `t${i}`, labels: ["INBOX"] })] }));
    for (const t of stored) await upsertThread(db, a.id, parseThread(t)!);
    const history: GmailHistoryRecord[] = stored.map((t, i) => ({ id: String(200 + i), messagesDeleted: [ref(`m${i}`, t.id)] }));
    const google = fakeGoogle([], { history: [{ historyId: "999", history }] });
    google.requests.length = 0;
    const r = await syncAccount(db, a, gmailForAccount(a as Account, google.fetch), { maxThreads: 5 });
    expect(google.requests.filter((q) => /\/threads\//.test(q.url))).toHaveLength(5);
    expect(r.historyId).toBe("204");
  });

  it("drops messages deleted in Gmail, so an archived thread leaves the inbox", async () => {
    const a = await account();
    const both = { id: "t1", messages: [fakeMessage({ id: "A", threadId: "t1", labels: ["INBOX"] }), fakeMessage({ id: "B", threadId: "t1", labels: ["INBOX"] })] };
    await upsertThread(db, a.id, parseThread(both)!);
    await upsertThread(db, a.id, parseThread({ id: "t1", messages: [both.messages[0]] })!);
    expect(await db.select().from(messages)).toHaveLength(1);
    const google = fakeGoogle([], { history: [{ historyId: "300", history: [{ id: "201", labelsRemoved: [ref("A", "t1", ["INBOX"], [])] }] }] });
    await syncAccount(db, a, gmailForAccount(a as Account, google.fetch));
    expect((await db.select().from(threads))[0].state).toBe("done");
  });

  it("fetches a reply sent from Gmail, even when history shows it only as a label change", async () => {
    const a = await account();
    const t = { id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1", labels: ["INBOX"] })] };
    await upsertThread(db, a.id, parseThread(t)!);
    const withReply = { id: "t1", messages: [...t.messages, fakeMessage({ id: "r1", threadId: "t1", labels: ["SENT"] })] };
    const google = fakeGoogle([withReply], { history: [{ historyId: "300", history: [{ id: "201", labelsRemoved: [ref("r1", "t1", ["DRAFT"], ["SENT"])] }] }] });
    await syncAccount(db, a, gmailForAccount(a as Account, google.fetch));
    expect((await db.select().from(messages)).map((m) => m.gmailMessageId).sort()).toEqual(["m1", "r1"]);
  });
});

describe("pacing lanes (D122)", () => {
  it("keeps background work slower and out of the screens' way", async () => {
    const t = 0;
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
    };
    const now = () => t;
    const bg = pacer("acc", { sleep, now, kind: "background" });
    const screen = pacer("acc", { sleep, now, kind: "screen" });
    for (let i = 0; i < 10; i++) await bg(10);
    // 100 units at 30 a second: the last one waits until about 3 s.
    expect(Math.max(...waits)).toBeCloseTo((90 / BACKGROUND_UNITS_PER_SECOND) * 1000, 0);
    waits.length = 0;
    await screen(10);
    expect(waits).toEqual([]);
    expect(UNITS_PER_SECOND + BACKGROUND_UNITS_PER_SECOND).toBeLessThanOrEqual(80);
  });
});
