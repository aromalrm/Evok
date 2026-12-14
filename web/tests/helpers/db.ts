import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import type { Db } from "@/db";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** A fresh in-memory Postgres with all migrations applied (pgvector from the PGlite extension). */
export async function createTestDb(): Promise<Db> {
  const client = new PGlite({ extensions: { vector } });
  // Supabase installs pgvector in the `extensions` schema; here it lives in public.
  await client.exec("CREATE EXTENSION IF NOT EXISTS vector;");
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  for (const { tag } of journal.entries) {
    const sqlText = readFileSync(join(MIGRATIONS, `${tag}.sql`), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      const clean = stmt
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .join("\n")
        .trim();
      if (!clean || /CREATE EXTENSION/i.test(clean)) continue;
      await client.exec(clean);
    }
  }
  return drizzle(client, { schema }) as unknown as Db;
}
