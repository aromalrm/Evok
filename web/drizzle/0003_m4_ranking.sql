CREATE TYPE "public"."annotation_category" AS ENUM('action', 'reply', 'fyi', 'promo');--> statement-breakpoint
CREATE TABLE "annotations" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"category" "annotation_category" NOT NULL,
	"score" integer NOT NULL,
	"user_score_override" integer,
	"summary_enc" text,
	"due_date" date,
	"needs_reply" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "annotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sender_stats" (
	"account_id" uuid NOT NULL,
	"sender_email" text NOT NULL,
	"replied_count" integer DEFAULT 0 NOT NULL,
	"dismissed_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sender_stats_account_id_sender_email_pk" PRIMARY KEY("account_id","sender_email")
);
--> statement-breakpoint
ALTER TABLE "sender_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sender_stats" ADD CONSTRAINT "sender_stats_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;