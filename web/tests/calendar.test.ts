import { describe, expect, it } from "vitest";
import { buildCalendar, dayKey, monthGrid, openInMonth } from "@/lib/calendar";
import type { FeedItem, TaskItem } from "@/lib/feed-types";

// D89: the To-do calendar.

const task = (over: Partial<TaskItem> = {}): TaskItem => ({
  id: "t1",
  title: "Sign the contract",
  dueDate: "2026-12-22",
  priority: "normal",
  doneAt: null,
  threadId: "th1",
  accountId: "a1",
  from: "Priya",
  fromEmail: "priya@example.com",
  subject: "Contract",
  sentAt: "2026-12-20T10:00:00Z",
  ...over,
});

const email = (
  id: string,
  over: Partial<FeedItem> = {},
  rank: Partial<NonNullable<FeedItem["rank"]>> | null = {},
): FeedItem => ({
  id,
  subject: `Subject ${id}`,
  from: { name: "Ada", email: "ada@example.com" },
  preview: "",
  lastMessageAt: "2026-12-20T10:00:00Z",
  messageCount: 1,
  unread: true,
  snoozeUntil: null,
  rank:
    rank === null
      ? null
      : {
          category: "action",
          score: 80,
          summary: null,
          dueDate: "2026-12-24",
          needsReply: false,
          corrected: false,
          ...rank,
        },
  ...over,
});

describe("buildCalendar", () => {
  it("puts tasks, To-do emails and top inbox emails on their due day", () => {
    const cal = buildCalendar(
      [task()],
      [email("l1")],
      [email("i1", {}, { dueDate: "2026-12-26" })],
    );
    expect(cal.get("2026-12-22")!.map((e) => e.kind)).toEqual(["task"]);
    expect(cal.get("2026-12-24")!.map((e) => e.kind)).toEqual(["todo"]);
    expect(cal.get("2026-12-26")!.map((e) => e.kind)).toEqual(["email"]);
    expect(cal.get("2026-12-22")![0].sender).toEqual({
      name: "Priya",
      email: "priya@example.com",
    });
  });

  it("uses the snooze day for a To-do email with no due date", () => {
    const back = new Date(2026, 11, 28, 9, 0);
    const cal = buildCalendar(
      [],
      [email("l1", { snoozeUntil: back.toISOString() }, { dueDate: null })],
      [],
    );
    expect(cal.get(dayKey(back))![0].note).toMatch(/^To-do · back/);
  });

  it("leaves out low, promo and undated inbox mail, and mail that already has a task", () => {
    const cal = buildCalendar(
      [task({ threadId: "i4" })],
      [],
      [
        email("i1", {}, { score: 40, category: "fyi" }),
        email("i2", {}, { category: "promo", score: 95 }),
        email("i3", {}, { dueDate: null }),
        email("i4"),
        email("i5", {}, null),
        email("i6", {}, { score: 40, category: "action" }),
      ],
    );
    const ids = [...cal.values()].flat().map((e) => e.key);
    expect(ids).toEqual(["t:t1", "i:i6"]);
  });

  it("does not show an email twice when it is both in To-do and the inbox", () => {
    const cal = buildCalendar([], [email("x")], [email("x")]);
    expect(cal.get("2026-12-24")).toHaveLength(1);
  });

  it("sorts open before done, tasks before emails, and counts only open ones", () => {
    const cal = buildCalendar(
      [
        task({ id: "d", doneAt: "2026-12-21T00:00:00Z" }),
        task({ id: "o", threadId: "th2" }),
      ],
      [email("l1", {}, { dueDate: "2026-12-22" })],
      [],
    );
    expect(cal.get("2026-12-22")!.map((e) => e.key)).toEqual([
      "t:o",
      "l:l1",
      "t:d",
    ]);
    expect(openInMonth(cal, 2026, 11)).toBe(2);
    expect(openInMonth(cal, 2026, 10)).toBe(0);
  });
});

describe("monthGrid", () => {
  it("covers whole weeks, Sunday first", () => {
    const weeks = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(weeks).toHaveLength(5);
    expect(weeks[0].map((d) => d.date)).toEqual([29, 30, 1, 2, 3, 4, 5]);
    expect(weeks[0][0].inMonth).toBe(false);
    expect(weeks[4].map((d) => d.date)).toEqual([27, 28, 29, 30, 31, 1, 2]);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });

  it("handles a month that starts on Sunday and February", () => {
    expect(monthGrid(2026, 10)[0][0]).toEqual({
      key: "2026-11-01",
      date: 1,
      inMonth: true,
    });
    expect(
      monthGrid(2026, 1)
        .flat()
        .filter((d) => d.inMonth),
    ).toHaveLength(28);
  });
});
