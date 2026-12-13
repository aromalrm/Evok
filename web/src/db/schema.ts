// Tables follow docs/PRD.md "Data model and API" (plus decisions D7 and D9).
// Later milestones add annotations, sender_stats, embeddings and drafts.
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const threadState = pgEnum("thread_state", ["inbox", "done", "later"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  tonePreference: text("tone_preference"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  googleSub: text("google_sub").notNull().unique(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  historyId: text("history_id"),
  watchExpiresAt: timestamp("watch_expires_at", { withTimezone: true }),
  backfillCompletedAt: timestamp("backfill_completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

export const threads = pgTable(
  "threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    gmailThreadId: text("gmail_thread_id").notNull(),
    subject: text("subject"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull(),
    state: threadState("state").notNull().default("inbox"),
    snoozeUntil: timestamp("snooze_until", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("threads_account_gmail_id").on(t.accountId, t.gmailThreadId),
    index("threads_feed").on(t.accountId, t.state, t.lastMessageAt),
  ],
).enableRLS();

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    gmailMessageId: text("gmail_message_id").notNull(),
    from: text("from"),
    to: text("to"),
    cc: text("cc"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    bodyTextEnc: text("body_text_enc"),
    bodyHtmlEnc: text("body_html_enc"),
    labels: text("labels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isSentByUser: boolean("is_sent_by_user").notNull().default(false),
  },
  (t) => [
    uniqueIndex("messages_account_gmail_id").on(t.accountId, t.gmailMessageId),
    index("messages_thread_sent").on(t.threadId, t.sentAt),
  ],
).enableRLS();

export type User = typeof users.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Thread = typeof threads.$inferSelect;
export type Message = typeof messages.$inferSelect;

export const actionType = pgEnum("action_type", ["done", "later", "undo"]);
export const actionStatus = pgEnum("action_status", ["pending", "applied", "failed"]);

export const actions = pgTable(
  "actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    type: actionType("type").notNull(),
    clientActionId: text("client_action_id").notNull().unique(),
    status: actionStatus("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("actions_thread").on(t.threadId)],
).enableRLS();

export type Action = typeof actions.$inferSelect;
