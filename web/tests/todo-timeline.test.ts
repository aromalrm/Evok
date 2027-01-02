import { describe, expect, it } from "vitest";
import type { FeedItem, TaskItem } from "@/lib/feed-types";
import { buildTimeline, firstWeekSection, summarize } from "@/lib/todo-timeline";

// Wednesday 16 Dec 2026, 10:00 local time.
const NOW = new Date(2026, 11, 16, 10, 0);

function email(id: string, opts: { due?: string | null; snooze?: string | null; lastFromYou?: boolean; last?: Date; added?: Date } = {}): FeedItem {
  return {
    id,
    subject: id,
    from: { name: null, email: null },
    preview: "",
    lastMessageAt: (opts.last ?? new Date(2026, 11, 15, 9)).toISOString(),
    messageCount: 1,
    unread: false,
    snoozeUntil: opts.snooze === undefined ? null : opts.snooze,
    lastFromYou: opts.lastFromYou ?? false,
    addedAt: opts.added?.toISOString() ?? null,
    rank: { category: "action", score: 60, summary: null, dueDate: opts.due ?? null, needsReply: false, corrected: false },
  };
}

function task(id: string, due: string | null, done = false): TaskItem {
  return { id, title: id, dueDate: due, priority: "normal", doneAt: done ? NOW.toISOString() : null, threadId: `th-${id}`, accountId: "a", from: null, subject: null, sentAt: NOW.toISOString() };
}

const shape = (tasks: TaskItem[], later: FeedItem[]) => buildTimeline(tasks, later, NOW).map((s) => [s.id, s.rows.map((r) => r.key)]);

describe("the To-do timeline (D111)", () => {
  it("puts emails moved to To-do in the last day on top, newest first (D123)", () => {
    const hour = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
    expect(
      shape(
        [task("t-old", "2026-12-14"), task("t-today", "2026-12-16")],
        [email("old-add", { added: hour(30) }), email("earlier", { added: hour(5), due: "2026-12-20" }), email("newest", { added: hour(0.1) })],
      ),
    ).toEqual([
      ["overdue", ["t:t-old"]],
      ["just_added", ["e:newest", "e:earlier"]],
      ["today", ["t:t-today"]],
      ["no_date", ["e:old-add"]],
    ]);
  });

  it("puts tasks and emails together, grouped by day in order", () => {
    expect(
      shape(
        [task("t-old", "2026-12-14"), task("t-today", "2026-12-16"), task("t-sat", "2026-12-19"), task("t-none", null)],
        [email("e-today", { due: "2026-12-16" }), email("e-tomorrow", { snooze: new Date(2026, 11, 17, 8).toISOString() }), email("e-none")],
      ),
    ).toEqual([
      ["overdue", ["t:t-old"]],
      ["today", ["t:t-today", "e:e-today"]],
      ["tomorrow", ["e:e-tomorrow"]],
      ["day:2026-12-19", ["t:t-sat"]],
      ["no_date", ["t:t-none", "e:e-none"]],
    ]);
  });

  it("keeps a ticked task on its own day, faded, never as overdue", () => {
    const s = buildTimeline([task("a", "2026-12-14", true), task("b", "2026-12-16", true), task("c", "2026-12-16")], [], NOW);
    expect(s.map((x) => x.id)).toEqual(["today", "day:2026-12-14"]);
    expect(s[0].rows.map((r) => r.key)).toEqual(["t:c", "t:b"]);
  });

  it("puts emails you are waiting on under Follow up", () => {
    const s = buildTimeline([], [email("w", { lastFromYou: true, last: new Date(2026, 11, 10, 9) })], NOW);
    expect(s.map((x) => x.id)).toEqual(["follow_up"]);
  });

  it("counts open items for the one count line, and finds where This week jumps", () => {
    const s = buildTimeline(
      [task("o", "2026-12-15"), task("t", "2026-12-16"), task("t2", "2026-12-16", true), task("m", "2026-12-17"), task("f", "2026-12-18"), task("next", "2026-12-23")],
      [email("s", { due: "2026-12-22" })],
      NOW,
    );
    expect(summarize(s, NOW)).toEqual({ overdue: 1, today: 1, tomorrow: 1, week: 2 });
    expect(firstWeekSection(s, NOW)).toBe("day:2026-12-18");
  });
});
