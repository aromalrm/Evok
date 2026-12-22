import { describe, expect, it } from "vitest";
import { flickTracker, swipeDirection } from "@/lib/swipe";

describe("swipe rules", () => {
  it("a long drag swipes; a short slow one doesn't", () => {
    expect(swipeDirection(120, 0)).toBe(1);
    expect(swipeDirection(-120, 0)).toBe(-1);
    expect(swipeDirection(60, 0.1)).toBe(0);
  });

  it("a short quick flick swipes, but only in the direction it moved", () => {
    expect(swipeDirection(60, 0.9)).toBe(1);
    expect(swipeDirection(-60, -0.9)).toBe(-1);
    expect(swipeDirection(60, -0.9)).toBe(0);
    expect(swipeDirection(20, 2)).toBe(0); // too short to count, however fast
  });

  it("one jumpy last sample doesn't fake a flick on a slow drag", () => {
    const f = flickTracker();
    f.start(0, 0);
    for (let t = 8; t <= 400; t += 8) f.move(t * 0.1, t); // 0.1 px/ms, 40px in 400ms
    f.move(44, 406); // a 4px jump in 6ms
    expect(f.speed(406)).toBeLessThan(0.2);
    expect(swipeDirection(44, f.speed(406))).toBe(0);
  });

  it("speed is forgotten when the finger rests before lifting", () => {
    const f = flickTracker();
    f.start(0, 0);
    f.move(30, 20);
    f.move(60, 40); // 1.5 px/ms
    expect(f.speed(50)).toBeCloseTo(1.5);
    expect(f.speed(1040)).toBe(0); // held still for a second, then lifted
    expect(swipeDirection(60, f.speed(1040))).toBe(0);
  });
});
