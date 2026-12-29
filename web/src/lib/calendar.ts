// D89: the To-do calendar. Pure helpers, shared by the browser and the tests.
import type { FeedItem, TaskItem } from "./feed-types";

/** Inbox emails at or above this score count as "top" and go on the calendar when they have a due date. */
export const TOP_SCORE = 70;

export type CalendarEntry = {
  key: string;
  kind: "task" | "email" | "todo";
  /** The day it belongs to, YYYY-MM-DD in the user's own time zone. */
  day: string;
  title: string;
  /** Short line under the title: "Task", "Due", "Back 9:00 AM"… */
  note: string;
  sender: { name: string; email: string | null };
  done: boolean;
  /** For opening it: a task's thread, or the email itself. */
  task?: TaskItem;
  item?: FeedItem;
};

/** YYYY-MM-DD for a date in the browser's time zone. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const senderOf = (i: FeedItem) => ({
  name: i.from?.name || i.from?.email || "Unknown",
  email: i.from?.email ?? null,
});

/**
 * Everything with a day, grouped by day: AI tasks by their due date, To-do emails by their due date
 * (else the day they come back from snooze), and top inbox emails by their due date. An email that
 * already has a task on the calendar is not shown twice; tasks come first within a day.
 */
export function buildCalendar(
  tasks: TaskItem[],
  later: FeedItem[],
  inbox: FeedItem[],
): Map<string, CalendarEntry[]> {
  const out = new Map<string, CalendarEntry[]>();
  const add = (e: CalendarEntry) =>
    out.set(e.day, [...(out.get(e.day) ?? []), e]);
  const withTask = new Set<string>();
  for (const t of tasks) {
    if (!t.dueDate) continue;
    withTask.add(t.threadId);
    add({
      key: `t:${t.id}`,
      kind: "task",
      day: t.dueDate,
      title: t.title,
      note: t.priority === "high" ? "Task · high" : "Task",
      sender: {
        name: t.from || t.fromEmail || "Unknown",
        email: t.fromEmail ?? null,
      },
      done: Boolean(t.doneAt),
      task: t,
    });
  }
  const seen = new Set<string>();
  for (const i of later) {
    if (seen.has(i.id) || withTask.has(i.id)) continue;
    const day =
      i.rank?.dueDate ??
      (i.snoozeUntil ? dayKey(new Date(i.snoozeUntil)) : null);
    if (!day) continue;
    seen.add(i.id);
    const note = i.rank?.dueDate
      ? "To-do · due"
      : `To-do · back ${new Date(i.snoozeUntil!).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
    add({
      key: `l:${i.id}`,
      kind: "todo",
      day,
      title: i.subject ?? "(no subject)",
      note,
      sender: senderOf(i),
      done: false,
      item: i,
    });
  }
  for (const i of inbox) {
    if (seen.has(i.id) || withTask.has(i.id) || !i.rank?.dueDate) continue;
    if (
      i.rank.category === "promo" ||
      (i.rank.score < TOP_SCORE && i.rank.category !== "action")
    )
      continue;
    seen.add(i.id);
    add({
      key: `i:${i.id}`,
      kind: "email",
      day: i.rank.dueDate,
      title: i.subject ?? "(no subject)",
      note: "Inbox · due",
      sender: senderOf(i),
      done: false,
      item: i,
    });
  }
  const order = { task: 0, todo: 1, email: 2 } as const;
  for (const list of out.values())
    list.sort(
      (a, b) =>
        Number(a.done) - Number(b.done) || order[a.kind] - order[b.kind],
    );
  return out;
}

export type GridDay = { key: string; date: number; inMonth: boolean };

/** The month as whole weeks (Sunday first): 4 to 6 rows of 7 days, with the edges of the months around it. */
export function monthGrid(year: number, month: number): GridDay[][] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const last = new Date(year, month + 1, 0);
  const weeks: GridDay[][] = [];
  for (
    let d = new Date(start);
    d <= last || d.getDay() !== 0;
    d.setDate(d.getDate() + 1)
  ) {
    if (d.getDay() === 0) weeks.push([]);
    weeks[weeks.length - 1].push({
      key: dayKey(d),
      date: d.getDate(),
      inMonth: d.getMonth() === month,
    });
  }
  return weeks;
}

/** Open (not done) entries in a month, for the big number at the top. */
export function openInMonth(
  cal: Map<string, CalendarEntry[]>,
  year: number,
  month: number,
): number {
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
  let n = 0;
  for (const [day, list] of cal)
    if (day.startsWith(prefix)) n += list.filter((e) => !e.done).length;
  return n;
}
