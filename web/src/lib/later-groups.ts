// Groups the Later list the way people work through it at a desk:
// overdue first, then due today, threads waiting on someone else, due soon, and the rest.

import type { FeedItem } from "./feed-types";

export type LaterGroupId = "overdue" | "today" | "follow_up" | "soon" | "no_date";

export type LaterGroup = { id: LaterGroupId; title: string; hint: string; items: FeedItem[] };

const GROUPS: { id: LaterGroupId; title: string; hint: string }[] = [
  { id: "overdue", title: "Overdue", hint: "Past the due date Evok found in the email" },
  { id: "today", title: "Due today", hint: "Due before the end of today" },
  { id: "follow_up", title: "Follow up", hint: "You replied last and have waited 2+ business days" },
  { id: "soon", title: "Due this week", hint: "Due in the next 7 days" },
  { id: "no_date", title: "No due date", hint: "Comes back at the time you picked" },
];

/** Follow up once the user has waited this many working days for an answer. */
export const FOLLOW_UP_BUSINESS_DAYS = 2;

/** Local calendar date as YYYY-MM-DD (due dates are calendar dates, not instants). */
export function localDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

/** Whole Mon–Fri days that have passed between `from` and `to` (local time). */
export function businessDaysBetween(from: Date, to: Date): number {
  if (to <= from) return 0;
  const cur = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  let n = 0;
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    const wd = cur.getDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export function laterGroupOf(item: FeedItem, now: Date): LaterGroupId {
  const today = localDay(now);
  const due = item.rank?.dueDate ?? null;
  if (due && due < today) return "overdue";
  if (due === today) return "today";
  if (item.lastFromYou && businessDaysBetween(new Date(item.lastMessageAt), now) >= FOLLOW_UP_BUSINESS_DAYS) return "follow_up";
  if (due && due <= addDays(today, 7)) return "soon";
  return "no_date";
}

/** Non-empty groups in display order. Due groups sort by due date, the rest by when they come back. */
export function groupLater(items: FeedItem[], now: Date): LaterGroup[] {
  const buckets = new Map<LaterGroupId, FeedItem[]>();
  for (const item of items) {
    const id = laterGroupOf(item, now);
    buckets.set(id, [...(buckets.get(id) ?? []), item]);
  }
  const bySnooze = (a: FeedItem, b: FeedItem) => (a.snoozeUntil ?? "").localeCompare(b.snoozeUntil ?? "");
  const byDue = (a: FeedItem, b: FeedItem) => (a.rank?.dueDate ?? "").localeCompare(b.rank?.dueDate ?? "") || bySnooze(a, b);
  const byWaiting = (a: FeedItem, b: FeedItem) => a.lastMessageAt.localeCompare(b.lastMessageAt);
  return GROUPS.flatMap((g) => {
    const list = buckets.get(g.id);
    if (!list?.length) return [];
    const sorted = [...list].sort(g.id === "follow_up" ? byWaiting : g.id === "no_date" ? bySnooze : byDue);
    return [{ ...g, items: sorted }];
  });
}
