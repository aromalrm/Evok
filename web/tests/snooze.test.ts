import { describe, expect, it } from "vitest";
import { snoozeOptions } from "@/lib/snooze";

const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);
const ids = (now: Date) => snoozeOptions(now).map((o) => o.id);

describe("snoozeOptions", () => {
  it("offers same-day options in the morning", () => {
    const now = local(2026, 12, 15, 9, 30); // Tuesday
    const opts = snoozeOptions(now);
    expect(ids(now)).toEqual(["later_today", "this_evening", "tomorrow", "weekend", "next_week"]);
    expect(opts[0].at).toEqual(local(2026, 12, 15, 12));
    expect(opts[1].at).toEqual(local(2026, 12, 15, 18));
    expect(opts[2].at).toEqual(local(2026, 12, 16, 8));
    expect(opts[3].at).toEqual(local(2026, 12, 19, 9)); // Saturday
    expect(opts[4].at).toEqual(local(2026, 12, 21, 8)); // Monday
  });

  it("drops same-day options late in the day and the weekend on Fridays", () => {
    expect(ids(local(2026, 12, 18, 20))).toEqual(["tomorrow", "next_week"]); // Friday night
  });

  it("on a Sunday, does not repeat Monday 8 AM as both tomorrow and next week", () => {
    const sunday = local(2026, 12, 20, 10);
    expect(ids(sunday)).toEqual(["later_today", "this_evening", "tomorrow"]);
  });

  it("every option is in the future", () => {
    for (let h = 0; h < 24; h++) {
      const now = local(2026, 12, 16, h, 45);
      for (const o of snoozeOptions(now)) expect(o.at.getTime()).toBeGreaterThan(now.getTime());
    }
  });
});
