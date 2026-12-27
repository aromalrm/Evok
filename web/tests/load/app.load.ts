/**
 * Prepares the "1000 people open the app at once" test: gives each load-test user 20 ranked
 * emails and writes one signed-in session cookie per user to LOAD_TOKENS. The requests
 * themselves are sent by scripts/load-open.mjs (node scripts/load-open.mjs <base-url> <token-file> <count>) against `next start` on the same database.
 */
import { writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import postgres from "postgres";
import { createSessionToken } from "@/server/session";

const URL_ = process.env.LOAD_DATABASE_URL;

describe.skipIf(!URL_ || !process.env.LOAD_TOKENS)("prepare app-open load test", () => {
  it("seeds 20 emails per user and signs everyone in", async () => {
    const sql = postgres(URL_!, { max: 1, onnotice: () => {} });
    try {
      // Copy each account's one email 19 more times, as distinct threads.
      const cols = (await sql`select column_name from information_schema.columns where table_name = 'threads' and column_name not in ('id', 'gmail_thread_id')`).map((r) => r.column_name as string);
      const list = sql.unsafe(cols.map((c) => `"${c}"`).join(", "));
      await sql`insert into threads (gmail_thread_id, ${list}) select t.gmail_thread_id || '-copy' || g, ${list} from threads t, generate_series(1, 19) g`;
      const users = await sql`select id from users`;
      const tokens = await Promise.all(users.map((u) => createSessionToken(u.id as string)));
      writeFileSync(process.env.LOAD_TOKENS!, tokens.join("\n"));
      const [{ n }] = await sql`select count(*)::int as n from threads`;
      console.log(`users ${users.length}, threads ${n}`);
    } finally {
      await sql.end();
    }
  });
});
