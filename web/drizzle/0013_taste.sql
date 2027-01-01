ALTER TABLE "users" ADD COLUMN "taste_profile_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "taste_learned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "taste_enabled" boolean DEFAULT true NOT NULL;