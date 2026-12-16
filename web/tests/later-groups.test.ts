import { describe, expect, it } from "vitest";
import type { FeedItem } from "@/lib/feed-types";
import { businessDaysBetween, groupLater, laterGroupOf } from "@/lib/later-groups";

// Wednesday 16 Dec 2026, 10:00 local time.
const NOW = new Date(2026, 11, 16, 10, 0);

function item(id: string, opts: { due?: string | null; lastFromYou?: boolean; last?: Date; snooze?: string } = {}): FeedItem {
  return {
    id,
    subject: id,
    from: { name: null, email: null },
    preview: "",
    lastMessageAt: (opts.last ?? new Date(2026, 11, 15, 9)).toISOString(),
    messageCount: 1,
    unread: false,
    snoozeUntil: opts.snooze ?? "2026-12-20T09:00:00.000Z",
    lastFromYou: opts.lastFromYou ?? false,
    rank: { category: "action", score: 60, summary: null, dueDate: opts.due ?? null, needsReply: false, corrected: false },
  };
}

describe("businessDaysBetween", () => {
  it("skips weekends", () => {
    // Fri 11 Dec -> Wed 16 Dec: Mon, Tue, Wed.
    expect(businessDaysBetween(new Date(2026, 11, 11, 17), NOW)).toBe(3);
    // Sat -> Mon is one working day.
    expect(businessDaysBetween(new Date(2026, 11, 12), new Date(2026, 11, 14))).toBe(1);
    expect(businessDaysBetween(NOW, new Date(2026, 11, 1))).toBe(0);
  });
});

describe("laterGroupOf", () => {
  it("puts each thread in exactly one group, most urgent first", () => {
    expect(laterGroupOf(item("a", { due: "2026-12-14" }), NOW)).toBe("overdue");
    expect(laterGroupOf(item("b", { due: "2026-12-16" }), NOW)).toBe("today");
    expect(laterGroupOf(item("c", { lastFromYou: true, last: new Date(2026, 11, 11, 12) }), NOW)).toBe("follow_up");
    expect(laterGroupOf(item("d", { due: "2026-12-22" }), NOW)).toBe("soon");
    expect(laterGroupOf(item("e", { due: "2027-01-30" }), NOW)).toBe("no_date");
    expect(laterGroupOf(item("f"), NOW)).toBe("no_date");
  });

  it("waits two business days before suggesting a follow-up", () => {
    expect(laterGroupOf(item("x", { lastFromYou: true, last: new Date(2026, 11, 15, 9) }), NOW)).toBe("no_date");
    expect(laterGroupOf(item("y", { lastFromYou: false, last: new Date(2026, 11, 1) }), NOW)).toBe("no_date");
  });

  it("keeps a due date ahead of follow-up", () => {
    expect(laterGroupOf(item("z", { due: "2026-12-16", lastFromYou: true, last: new Date(2026, 11, 1) }), NOW)).toBe("today");
  });

  it("treats an unranked thread as having no due date", () => {
    expect(laterGroupOf({ ...item("u"), rank: null }, NOW)).toBe("no_date");
  });
});

describe("groupLater", () => {
  it("returns non-empty groups in order, each sorted", () => {
    const groups = groupLater(
      [
        item("late2", { due: "2026-12-15" }),
        item("none2", { snooze: "2026-12-25T09:00:00.000Z" }),
        item("late1", { due: "2026-12-10" }),
        item("none1", { snooze: "2026-12-18T09:00:00.000Z" }),
        item("wait", { lastFromYou: true, last: new Date(2026, 11, 9) }),
      ],
      NOW,
    );
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([
      ["overdue", ["late1", "late2"]],
      ["follow_up", ["wait"]],
      ["no_date", ["none1", "none2"]],
    ]);
  });

  it("returns nothing for an empty list", () => {
    expect(groupLater([], NOW)).toEqual([]);
  });
});
