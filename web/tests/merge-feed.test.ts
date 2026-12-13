import { describe, expect, it } from "vitest";
import { mergeFeed } from "@/lib/merge-feed";

const item = (id: string, hour: number, extra: Record<string, unknown> = {}) => ({
  id,
  lastMessageAt: new Date(Date.UTC(2026, 11, 13, hour)).toISOString(),
  ...extra,
});
const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe("mergeFeed", () => {
  it("puts new mail right behind the current card, never on top of it", () => {
    const current = [item("a", 5), item("b", 4)];
    const fresh = [item("new", 9), item("a", 5), item("b", 4)];
    expect(ids(mergeFeed(current, fresh, true))).toEqual(["a", "new", "b"]);
  });

  it("updates changed threads in place", () => {
    const merged = mergeFeed([item("a", 5, { messageCount: 1 }), item("b", 4, { messageCount: 1 })], [item("a", 5), item("b", 6, { messageCount: 2 })], true);
    expect(merged[1]).toMatchObject({ id: "b", messageCount: 2 });
  });

  it("drops threads that left the inbox elsewhere, but keeps the current card", () => {
    const current = [item("a", 5), item("b", 4), item("c", 3)];
    expect(ids(mergeFeed(current, [item("c", 3)], true))).toEqual(["a", "c"]);
  });

  it("keeps older cards the fresh first page does not cover", () => {
    const current = [item("a", 9), item("old", 1)];
    const fresh = [item("a", 9), item("b", 8)];
    expect(ids(mergeFeed(current, fresh, false))).toEqual(["a", "b", "old"]);
  });

  it("handles an empty stack", () => {
    expect(ids(mergeFeed([], [item("x", 1)], true))).toEqual(["x"]);
  });
});
