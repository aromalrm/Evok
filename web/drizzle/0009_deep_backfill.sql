ALTER TABLE "accounts" ADD COLUMN "deep_backfill_cursor" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "deep_backfill_completed_at" timestamp with time zone;