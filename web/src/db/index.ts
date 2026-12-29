import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

/** Driver-agnostic database type (postgres.js in the app, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const cached = new Map<number, Db>();

/**
 * Connections for the every-minute job, which works on many inboxes at once (D74). Supabase's
 * transaction pooler shares them, so this costs the database little.
 */
export const JOB_POOL = 8;

/**
 * Returns the shared database client, or null when DATABASE_URL is not set. Pages and API calls
 * use one connection each (many servers run at once); the every-minute job asks for JOB_POOL.
 */
export function getDb(pool = 1): Db | null {
  const hit = cached.get(pool);
  if (hit) return hit;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  // onnotice: Postgres notices such as "word is too long to be indexed" (a long link in an email)
  // are not errors, and printed one per long word they buried real warnings in the logs (D88).
  const client = postgres(url, { prepare: false, max: pool, onnotice: () => {} });
  const db = drizzle(client, { schema }) as unknown as Db;
  cached.set(pool, db);
  return db;
}

/** A ping function for the health check, or null when no database is configured. */
export function getDbPing(): (() => Promise<void>) | null {
  const db = getDb();
  if (!db) return null;
  return async () => {
    await db.execute(sql`select 1`);
  };
}
