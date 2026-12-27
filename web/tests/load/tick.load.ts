/**
 * Load test for the every-minute job (runTick), as production runs it: one function, one database
 * connection, the real 40-second budget and 5 inboxes at a time. Gmail and OpenAI are fakes that
 * answer after realistic delays; no real mail, Google or OpenAI is touched.
 *
 * LOAD_DATABASE_URL must point at a throwaway Postgres with the migrations applied: it is wiped.
 */
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { JOB_POOL, type Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { encrypt } from "@/server/crypto";
import { gmailForAccount } from "@/server/accounts";
import { runTick } from "@/server/sync/jobs";
import type { Ranker } from "@/server/ranking/ai";
import type { Embedder } from "@/server/search/embed";
import { fakeMessage } from "../helpers/gmail";

const URL_ = process.env.LOAD_DATABASE_URL;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const DELAY = { gmail: 150, token: 100, rank: 1000, embed: 300 };

function db(): { db: Db; end: () => Promise<void> } {
  // As production runs the job: JOB_POOL connections (D74).
  const client = postgres(URL_!, { prepare: false, max: JOB_POOL, onnotice: () => {} });
  return { db: drizzle(client, { schema }) as unknown as Db, end: () => client.end() };
}

/** Fake Google: each inbox gets `perTick` new emails since its last check, every call slowed like the real API. */
function fakeGoogle(perTick: number) {
  let gmailCalls = 0;
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host === "oauth2.googleapis.com") {
      await wait(DELAY.token);
      return json({ access_token: "fake", expires_in: 3600, scope: "", token_type: "Bearer" });
    }
    gmailCalls++;
    await wait(DELAY.gmail);
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/history") {
      const start = Number(url.searchParams.get("startHistoryId"));
      const next = start + 1;
      const history = Array.from({ length: perTick }, (_, i) => {
        const id = `t${start}-${i}`;
        return { id: String(next), messagesAdded: [{ message: { id: `m${id}`, threadId: id } }] };
      });
      return json({ history, historyId: String(next) });
    }
    const t = /^\/threads\/(.+)$/.exec(path);
    if (t) {
      const id = decodeURIComponent(t[1]);
      const text = "Hi, quick note about the plan for Thursday. ".repeat(40);
      return json({ id, messages: [fakeMessage({ id: `m${id}`, threadId: id, subject: `Update ${id}`, text, html: `<p>${text}</p>`, at: new Date() })] });
    }
    if (path === "/profile") return json({ historyId: "1000" });
    return json({ error: "unexpected" }, 500);
  }) as typeof fetch;
  return { fetchFn, calls: () => gmailCalls };
}

const ranker: Ranker = {
  model: "fake",
  promptVersion: "fake",
  async rank() {
    await wait(DELAY.rank);
    return { score: 50, category: "fyi", summary: "A short summary.", dueDate: null, needsReply: false };
  },
};
const embedder: Embedder = {
  model: "fake",
  async embed(texts) {
    await wait(DELAY.embed);
    return { vectors: texts.map(() => Array.from({ length: 1024 }, () => 0.01)), tokens: texts.length * 50 };
  },
};

async function seed(d: Db, n: number) {
  await d.execute(sql`truncate users cascade`);
  for (let start = 0; start < n; start += 200) {
    const batch = Array.from({ length: Math.min(200, n - start) }, (_, i) => `load${start + i}@example.com`);
    const us = await d.insert(users).values(batch.map((email) => ({ email, name: email }))).returning();
    await d.insert(accounts).values(
      us.map((u) => ({
        userId: u.id,
        googleSub: `sub-${u.email}`,
        email: u.email,
        refreshTokenEnc: encrypt(`refresh-${u.email}`),
        historyId: "1000",
        backfillCompletedAt: new Date(),
        deepBackfillCompletedAt: new Date(),
      })),
    );
  }
}

const results: string[] = [];

describe.skipIf(!URL_)("every-minute job under load", () => {
  for (const [n, perTick] of [
    [100, 0],
    [100, 1],
    [500, 0],
    [500, 1],
    [1000, 0],
    [1000, 1],
  ] as const) {
    it(`${n} inboxes, ${perTick} new email each`, async () => {
      const { db: d, end } = db();
      try {
        await seed(d, n);
        const google = fakeGoogle(perTick);
        const t0 = Date.now();
        const r = await runTick(d, (a: Account) => gmailForAccount(a, google.fetchFn), new Date(), ranker, { embedder });
        const secs = ((Date.now() - t0) / 1000).toFixed(1);
        const line = `${String(n).padStart(4)} inboxes, ${perTick} new each: synced ${r.accounts.synced}, skipped ${r.skipped}, failed ${r.accounts.failed}, ranked ${r.ranked}, ${secs}s, ${google.calls()} Gmail calls`;
        results.push(line);
        console.log(line);
        if (process.env.LOAD_OUT) appendFileSync(process.env.LOAD_OUT, line + "\n");
        expect(r.accounts.failed).toBe(0);
      } finally {
        await end();
      }
    });
  }
  it("summary", () => console.log("\n" + results.join("\n")));
});
