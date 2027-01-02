// Shared by the server feed and the browser.

export type FeedItem = {
  id: string;
  subject: string | null;
  from: { name: string | null; email: string | null };
  preview: string;
  lastMessageAt: string;
  messageCount: number;
  unread: boolean;
  snoozeUntil: string | null;
  /** When the email was moved to To-do (To-do list only); the newest go on top (D123). */
  addedAt?: string | null;
  /** In To-do because the AI labels it Needs action; it is still in the inbox too (D126). */
  autoTodo?: boolean;
  /** True when the newest message in the thread was sent by the user (they are waiting on a reply). */
  lastFromYou?: boolean;
  /** The Gmail account the thread is in (M10); shown when more than one account is connected. */
  account?: string;
  /** Null until the thread is ranked. */
  rank: {
    category: "action" | "reply" | "fyi" | "promo";
    score: number;
    summary: string | null;
    dueDate: string | null;
    needsReply: boolean;
    corrected: boolean;
  } | null;
};

/** Threads below this score are "low priority" (Clear all low priority). */
export const LOW_PRIORITY_BELOW = 30;
/** Unranked threads sort as if they scored this. */
export const UNRANKED_SCORE = 50;

export type FeedPage = {
  items: FeedItem[];
  nextCursor: string | null;
  /** Inbox emails per label; on the first page of the whole inbox only (D126). */
  counts?: Record<"action" | "reply" | "fyi" | "promo", number>;
};

/** D86: a task the AI found in an email, as the To-do screen shows it. */
export type TaskItem = {
  id: string;
  title: string;
  dueDate: string | null;
  priority: "high" | "normal";
  doneAt: string | null;
  threadId: string;
  accountId: string;
  from: string | null;
  /** The sender's address, for their logo (D89). */
  fromEmail?: string | null;
  subject: string | null;
  sentAt: string;
};
