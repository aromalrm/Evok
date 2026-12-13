import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// Migrations need a session connection: use Supabase's session pooler (port 5432),
// not the transaction pooler the app uses at runtime.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
  },
});
