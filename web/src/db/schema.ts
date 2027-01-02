// Tables follow docs/PRD.md "Data model and API" (plus the decisions in its log).
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  halfvec,
} from "drizzle-orm/pg-core";

/** Postgres full-text vector (PRD D3: built from body text; word-level, unlike the encrypted bodies). */
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const threadState = pgEnum("thread_state", ["inbox", "done", "later"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  tonePreference: text("tone_preference"),
  /** Push notifications for mail scoring at least this much; null = off (PRD F7). */
  notifyThreshold: integer("notify_threshold"),
  /** Goes up by one on sign-out: every session token carries the version it was issued for (D53). */
  sessionVersion: integer("session_version").notNull().default(0),
  /** When the profile photo was last uploaded; null = none. The photo itself is in Supabase Storage (D60). */
  avatarUpdatedAt: timestamp("avatar_updated_at", { withTimezone: true }),
  /** D113 Taste: the learned writing style, encrypted JSON (a list of short lines); null = not learned. */
  tasteProfileEnc: text("taste_profile_enc"),
  /** When the profile was last learned from sent mail (D113). */
  tasteLearnedAt: timestamp("taste_learned_at", { withTimezone: true }),
  /** Drafts follow the profile only while this is on (D113). */
  tasteEnabled: boolean("taste_enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  googleSub: text("google_sub").notNull().unique(),
  /** This Gmail account's address (M10: a user can connect several). Replies are sent from it. */
  email: text("email").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  historyId: text("history_id"),
  watchExpiresAt: timestamp("watch_expires_at", { withTimezone: true }),
  /** The quick import (last 7 days) is done and the inbox can open (D56). */
  backfillCompletedAt: timestamp("backfill_completed_at", { withTimezone: true }),
  /** Background import of days 8-30, one page per tick: where to resume, and when it finished (D56). */
  deepBackfillCursor: text("deep_backfill_cursor"),
  deepBackfillCompletedAt: timestamp("deep_backfill_completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("accounts_email").on(t.email)]).enableRLS();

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
    /**
     * D128: Gmail's version of this thread (its historyId): the last Gmail change Evok holds. A
     * copy from Gmail older than this is stale and never overwrites a newer change (a Done).
     */
    gmailHistoryId: bigint("gmail_history_id", { mode: "number" }),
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
    searchTsv: tsvector("search_tsv"),
    /** Set once the message has its search vector and embeddings (M7 indexer). */
    indexedAt: timestamp("indexed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("messages_account_gmail_id").on(t.accountId, t.gmailMessageId),
    index("messages_thread_sent").on(t.threadId, t.sentAt),
    index("messages_search").using("gin", t.searchTsv),
    index("messages_unindexed").on(t.accountId).where(sql`${t.indexedAt} is null`),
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

export const annotationCategory = pgEnum("annotation_category", ["action", "reply", "fyi", "promo"]);

/** AI or rule ranking, stored once per message (PRD F4). The summary is email content, so it is encrypted. */
export const annotations = pgTable("annotations", {
  messageId: uuid("message_id")
    .primaryKey()
    .references(() => messages.id, { onDelete: "cascade" }),
  category: annotationCategory("category").notNull(),
  score: integer("score").notNull(),
  userScoreOverride: integer("user_score_override"),
  summaryEnc: text("summary_enc"),
  dueDate: date("due_date", { mode: "string" }),
  needsReply: boolean("needs_reply").notNull().default(false),
  model: text("model").notNull(),
  promptVersion: text("prompt_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * D86: tasks the AI found in an email ("Sign the contract by Friday"), shown in To-do with a
 * checkbox. Up to 3 per message, from the same AI call that ranks it. The title is encrypted like
 * summaries. Ticking a task only sets done_at; the email stays where it is.
 */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    /** 0, 1 or 2: the task's place in the AI's list, so re-ranking a message updates, not duplicates. */
    position: integer("position").notNull(),
    titleEnc: text("title_enc").notNull(),
    dueDate: date("due_date", { mode: "string" }),
    /** "high" when the email makes it urgent, else "normal". */
    priority: text("priority").notNull().default("normal"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tasks_message_position").on(t.messageId, t.position), index("tasks_account_open").on(t.accountId, t.doneAt)],
).enableRLS();

/** How often the user replies to or dismisses a sender. Recomputed from messages and actions, so it is idempotent. */
export const senderStats = pgTable(
  "sender_stats",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    senderEmail: text("sender_email").notNull(),
    repliedCount: integer("replied_count").notNull().default(0),
    dismissedCount: integer("dismissed_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.senderEmail] })],
).enableRLS();

export type Annotation = typeof annotations.$inferSelect;
export type SenderStats = typeof senderStats.$inferSelect;

export const draftStatus = pgEnum("draft_status", ["draft", "sending", "sent"]);

/**
 * AI reply drafts (PRD F5). All text is email content, so it is encrypted: the user's points,
 * the model's draft and the text actually sent. "sending" guards against a double send.
 */
export const drafts = pgTable(
  "drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    inputTextEnc: text("input_text_enc").notNull(),
    outputTextEnc: text("output_text_enc").notNull(),
    finalTextEnc: text("final_text_enc"),
    status: draftStatus("status").notNull().default("draft"),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    sentGmailMessageId: text("sent_gmail_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("drafts_thread").on(t.threadId)],
).enableRLS();

export type Draft = typeof drafts.$inferSelect;

/**
 * AI spend per user per UTC day (PRD: "log tokens per user per day; set a daily cap").
 * `kind` is rank, draft or transcribe. Counts only, never content.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    kind: text("kind").notNull(),
    calls: integer("calls").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    audioSeconds: integer("audio_seconds").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.kind] })],
).enableRLS();

/** Fixed-window request counters per user and bucket (e.g. "drafts"), for rate limits. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bucket] })],
).enableRLS();

/**
 * Embeddings of message text (OpenAI, D55), for "ask your inbox" (PRD F6). Up to a few chunks per
 * message. `account_id` is copied from the message so a search scans only one user's vectors.
 */
export const embeddings = pgTable(
  "embeddings",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    // Half precision, 512 numbers (D75).
    embedding: halfvec("embedding", { dimensions: 512 }).notNull(),
    model: text("model").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.chunkIndex] }), index("embeddings_account").on(t.accountId)],
).enableRLS();

/** Browser push subscriptions (PRD F7). One row per browser; the endpoint is the browser's address. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("push_subscriptions_user").on(t.userId)],
).enableRLS();
