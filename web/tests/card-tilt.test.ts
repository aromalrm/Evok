import { describe, expect, it } from "vitest";
import { cardTilt, fanStyle } from "@/lib/swipe";

const at = (dx: number, extra: Partial<{ dragging: boolean; leaving: boolean }> = {}) =>
  cardTilt(dx, { width: 400, dragging: true, leaving: false, ...extra });
const lean = (t: string | undefined) => Number(/rotate\((-?[\d.]+)deg\)/.exec(t ?? "")?.[1] ?? 0);

describe("card tilt (D77)", () => {
  it("is upright at rest and follows the finger, leaning towards it", () => {
    expect(at(0).card.transform).toBeUndefined();
    expect(at(0).turn).toBe(0);
    expect(at(100).card.transition).toBe("none");
    expect(at(100).card.transform).toContain("translateX(100px)");
    expect(lean(at(100).card.transform)).toBeGreaterThan(0);
    expect(lean(at(-100).card.transform)).toBeLessThan(0);
    // Never leans more than the limit, however far it is dragged.
    expect(Math.abs(lean(at(5000).card.transform))).toBeLessThanOrEqual(14);
  });

  it("springs back with a transition when let go, and flies off tipping further once swiped", () => {
    expect(at(0, { dragging: false }).card.transition).toMatch(/^transform \d+ms/);
    const gone = at(1000, { dragging: false, leaving: true });
    expect(gone.turn).toBe(1);
    expect(Math.abs(lean(gone.card.transform))).toBeGreaterThan(14);
  });

  it("tells the deck how far the card is from leaving", () => {
    expect(at(120).turn).toBeCloseTo(0.5, 5);
    expect(at(-240).turn).toBe(1);
  });
});

describe("fanned deck (D77)", () => {
  it("keeps the top card flat and fans the rest out right, left, right", () => {
    expect(fanStyle(0, true).transform).toBeUndefined();
    expect(fanStyle(1, true).transform).toMatch(/rotate\(calc\(4\.5deg/);
    expect(fanStyle(2, true).transform).toContain("rotate(-4.5deg)");
    expect(fanStyle(3, true).transform).toContain("rotate(9deg)");
  });

  it("swings the next card in as the top one is dragged away, and stacks them in order", () => {
    expect(fanStyle(1, true).transform).toContain("var(--turn, 0)");
    const z = [0, 1, 2, 3].map((d) => Number(fanStyle(d, true).zIndex));
    expect(z).toEqual([...z].sort((a, b) => b - a));
  });

  it("glides between places unless motion is reduced", () => {
    expect(fanStyle(2, false).transition).toMatch(/^transform/);
    expect(fanStyle(2, true).transition).toBeUndefined();
  });
});
