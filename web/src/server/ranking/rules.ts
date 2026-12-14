import type { BulkHeaders } from "../sync/parse";

export type RuleInput = {
  fromEmail: string | null;
  labels: string[];
  isSentByUser: boolean;
  bulkHeaders: BulkHeaders;
};

export type RuleResult = {
  category: "fyi" | "promo";
  score: number;
  reason: "sent_by_user" | "promotions" | "social" | "newsletter" | "bulk" | "automated" | "noreply";
};

const NOREPLY = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounce[s]?|newsletters?|news|marketing|promo(tions)?|deals|offers)([+.\-_].*)?@/i;

/**
 * PRD ranking step 1: newsletter headers and known bulk senders get a low score with no AI call.
 * Returns null when the message needs the model.
 */
export function applyRules(m: RuleInput): RuleResult | null {
  if (m.isSentByUser) return { category: "fyi", score: 10, reason: "sent_by_user" };
  if (m.labels.includes("CATEGORY_PROMOTIONS")) return { category: "promo", score: 5, reason: "promotions" };
  if (m.labels.includes("CATEGORY_SOCIAL")) return { category: "promo", score: 10, reason: "social" };
  const h = m.bulkHeaders;
  if (h.listUnsubscribe || h.listId) return { category: "promo", score: 10, reason: "newsletter" };
  if (h.precedence === "bulk" || h.precedence === "list" || h.precedence === "junk") {
    return { category: "promo", score: 10, reason: "bulk" };
  }
  if (h.autoSubmitted && h.autoSubmitted !== "no") return { category: "fyi", score: 15, reason: "automated" };
  if (m.fromEmail && NOREPLY.test(m.fromEmail)) return { category: "fyi", score: 15, reason: "noreply" };
  return null;
}

/** PRD ranking step 3: up to +15 for senders the user replies to, down to -15 for ones they dismiss. */
export function senderAdjustment(stats: { repliedCount: number; dismissedCount: number } | null): number {
  if (!stats) return 0;
  const { repliedCount: r, dismissedCount: d } = stats;
  return Math.round((15 * (r - d)) / Math.max(r + d, 3));
}

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}
