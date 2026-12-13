import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema";

type Db = ReturnType<typeof drizzle<typeof schema>>;

let cached: Db | null = null;

/** Returns the shared database client, or null when DATABASE_URL is not set. */
export function getDb(): Db | null {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  const client = postgres(url, { prepare: false, max: 1 });
  cached = drizzle(client, { schema });
  return cached;
}

/** A ping function for the health check, or null when no database is configured. */
export function getDbPing(): (() => Promise<void>) | null {
  const db = getDb();
  if (!db) return null;
  return async () => {
    await db.execute(sql`select 1`);
  };
}
