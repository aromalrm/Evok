// D111: To-do as one timeline. Tasks and To-do emails sit together, grouped by day.
// Pure helpers, shared by the browser and the tests.
import type { FeedItem, TaskItem } from "./feed-types";
import { FOLLOW_UP_BUSINESS_DAYS, businessDaysBetween, localDay } from "./later-groups";

export type TimelineRow =
  | { kind: "task"; key: string; task: TaskItem; done: boolean }
  | { kind: "email"; key: string; item: FeedItem; done: false };

export type TimelineSectionId = "just_added" | "overdue" | "today" | "tomorrow" | `day:${string}` | "follow_up" | "no_date";

export type TimelineSection = { id: TimelineSectionId; title: string; rows: TimelineRow[] };

export type TimelineSummary = { overdue: number; today: number; tomorrow: number; week: number };

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

/** The day an email belongs to: its due date, else the day it comes back from snooze. */
export function emailDay(item: FeedItem): string | null {
  return item.rank?.dueDate ?? (item.snoozeUntil ? localDay(new Date(item.snoozeUntil)) : null);
}

/** "Sat Jan 2" for a YYYY-MM-DD day. */
export function dayTitle(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** "Jan 7": a short date, no weekday or time (the section already says the day). */
export function shortDate(at: Date): string {
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const isFollowUp = (item: FeedItem, now: Date) =>
  !item.rank?.dueDate && !!item.lastFromYou && businessDaysBetween(new Date(item.lastMessageAt), now) >= FOLLOW_UP_BUSINESS_DAYS;

/** D123: an email moved to To-do stays on top, in "Just added", for a day. */
export const JUST_ADDED_MS = 24 * 3_600_000;
const justAdded = (item: FeedItem, now: Date) => {
  const at = item.addedAt ? new Date(item.addedAt).getTime() : NaN;
  return at > now.getTime() - JUST_ADDED_MS;
};

/**
 * Sections in order: Overdue, then Just added (emails moved to To-do in the last day, newest
 * first; D125), Today, Tomorrow, then each later day, then Follow up (you replied
 * and are waiting), then No date. Within a day, open tasks come first, then emails, then ticked
 * tasks. A ticked task is never overdue: it stays on its own day, faded.
 */
export function buildTimeline(tasks: TaskItem[], later: FeedItem[], now: Date): TimelineSection[] {
  const today = localDay(now);
  const tomorrow = addDays(today, 1);
  const byId = new Map<string, TimelineRow[]>();
  const put = (id: TimelineSectionId, row: TimelineRow) => byId.set(id, [...(byId.get(id) ?? []), row]);
  const place = (day: string | null, done: boolean): TimelineSectionId => {
    if (!day) return "no_date";
    if (day < today) return done ? `day:${day}` : "overdue";
    if (day === today) return "today";
    if (day === tomorrow) return "tomorrow";
    return `day:${day}`;
  };
  const dayOf = new Map<string, string | null>();
  for (const t of tasks) {
    const row: TimelineRow = { kind: "task", key: `t:${t.id}`, task: t, done: !!t.doneAt };
    dayOf.set(row.key, t.dueDate);
    put(place(t.dueDate, row.done), row);
  }
  for (const i of later) {
    const row: TimelineRow = { kind: "email", key: `e:${i.id}`, item: i, done: false };
    const day = emailDay(i);
    dayOf.set(row.key, day);
    put(justAdded(i, now) ? "just_added" : isFollowUp(i, now) ? "follow_up" : place(day, false), row);
  }
  const rank = (r: TimelineRow) => (r.kind === "task" ? (r.done ? 2 : 0) : 1);
  const order = (a: TimelineRow, b: TimelineRow) =>
    (dayOf.get(a.key) ?? "").localeCompare(dayOf.get(b.key) ?? "") || rank(a) - rank(b);

  const later_days = [...byId.keys()].filter((k): k is `day:${string}` => k.startsWith("day:")).sort();
  const ids: TimelineSectionId[] = ["overdue", "just_added", "today", "tomorrow", ...later_days, "follow_up", "no_date"];
  const title = (id: TimelineSectionId) =>
    id === "just_added" ? "Just added" : id === "overdue" ? "Overdue" : id === "today" ? "Today" : id === "tomorrow" ? "Tomorrow" : id === "follow_up" ? "Follow up" : id === "no_date" ? "No date" : dayTitle(id.slice(4));
  return ids.flatMap((id) => {
    const rows = byId.get(id);
    if (!rows?.length) return [];
    const newest = (a: TimelineRow, b: TimelineRow) =>
      (b.kind === "email" ? (b.item.addedAt ?? "") : "").localeCompare(a.kind === "email" ? (a.item.addedAt ?? "") : "");
    return [{ id, title: title(id), rows: [...rows].sort(id === "just_added" ? newest : order) }];
  });
}

/** Open items only. "week" is the rest of the next 7 days, after today and tomorrow. */
export function summarize(sections: TimelineSection[], now: Date): TimelineSummary {
  const weekEnd = addDays(localDay(now), 6);
  const open = (s: TimelineSection) => s.rows.filter((r) => !r.done).length;
  const out: TimelineSummary = { overdue: 0, today: 0, tomorrow: 0, week: 0 };
  for (const s of sections) {
    if (s.id === "overdue" || s.id === "today" || s.id === "tomorrow") out[s.id] += open(s);
    else if (s.id.startsWith("day:") && s.id.slice(4) <= weekEnd && s.id.slice(4) > localDay(now)) out.week += open(s);
  }
  return out;
}

/** The section "This week" jumps to: the first later day within the week. */
export function firstWeekSection(sections: TimelineSection[], now: Date): TimelineSectionId | null {
  const weekEnd = addDays(localDay(now), 6);
  return sections.find((s) => s.id.startsWith("day:") && s.id.slice(4) <= weekEnd && s.rows.some((r) => !r.done))?.id ?? null;
}
