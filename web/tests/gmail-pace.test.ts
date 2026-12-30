import { beforeEach, describe, expect, it } from "vitest";
import {
  BURST_UNITS,
  pacer,
  resetPace,
  UNITS_PER_SECOND,
} from "@/server/google/pace";

describe("Gmail pacing per inbox (D97)", () => {
  beforeEach(() => resetPace());

  function clock() {
    let t = 1_000_000;
    const waits: number[] = [];
    return {
      now: () => t,
      sleep: async (ms: number) => void (waits.push(ms), (t += ms)),
      waits,
      at: () => t,
    };
  }

  it("lets a small burst through at once, then spaces calls to the rate", async () => {
    const c = clock();
    const pace = pacer("a", c);
    const start = c.at();
    for (let i = 0; i < 4; i++) await pace(10); // 40 units: the burst
    expect(c.waits).toEqual([]);
    for (let i = 0; i < 16; i++) await pace(10); // 160 more units
    const seconds = (c.at() - start) / 1000;
    // The last call (units 190 to 200) starts when its booking, less the burst, comes up.
    expect(seconds).toBeCloseTo((200 - BURST_UNITS - 10) / UNITS_PER_SECOND, 5);
    // So 200 units took about 1.9 s: never more than the rate plus the burst.
    expect(200).toBeLessThanOrEqual(
      UNITS_PER_SECOND * seconds + BURST_UNITS + 10 + 1e-6,
    );
  });

  it("keeps each inbox in its own lane", async () => {
    const c = clock();
    const a = pacer("a", c);
    const b = pacer("b", c);
    for (let i = 0; i < 4; i++) await a(10);
    await b(10);
    expect(c.waits).toEqual([]);
  });

  it("refills after a quiet spell", async () => {
    const c = clock();
    const pace = pacer("a", c);
    for (let i = 0; i < 10; i++) await pace(10);
    const before = c.waits.length;
    await c.sleep(5_000);
    c.waits.length = before;
    for (let i = 0; i < 4; i++) await pace(10);
    expect(c.waits.length).toBe(before);
  });
});
