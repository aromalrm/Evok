CREATE TYPE "public"."draft_status" AS ENUM('draft', 'sending', 'sent');--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"input_text_enc" text NOT NULL,
	"output_text_enc" text NOT NULL,
	"final_text_enc" text,
	"status" "draft_status" DEFAULT 'draft' NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"sent_gmail_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drafts_thread" ON "drafts" USING btree ("thread_id");