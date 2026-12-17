-- M10: each Gmail account keeps its own address. Existing accounts take their user's email.
ALTER TABLE "accounts" ADD COLUMN "email" text;--> statement-breakpoint
UPDATE "accounts" SET "email" = "users"."email" FROM "users" WHERE "users"."id" = "accounts"."user_id";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "email" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "accounts_email" ON "accounts" USING btree ("email");
