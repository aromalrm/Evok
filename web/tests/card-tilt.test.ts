import { describe, expect, it } from "vitest";
import { cardTilt, stackStyle } from "@/lib/swipe";

const at = (
  dx: number,
  extra: Partial<{ dragging: boolean; leaving: boolean }> = {},
) => cardTilt(dx, { width: 400, dragging: true, leaving: false, ...extra });
const lean = (t: string | undefined) =>
  Number(/rotate\((-?[\d.]+)deg\)/.exec(t ?? "")?.[1] ?? 0);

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
    expect(at(0, { dragging: false }).card.transition).toMatch(
      /^transform \d+ms/,
    );
    const gone = at(1000, { dragging: false, leaving: true });
    expect(gone.turn).toBe(1);
    expect(Math.abs(lean(gone.card.transform))).toBeGreaterThan(14);
  });

  it("tells the deck how far the card is from leaving", () => {
    expect(at(120).turn).toBeCloseTo(0.5, 5);
    expect(at(-240).turn).toBe(1);
  });
});

describe("card stack (D99)", () => {
  it("keeps the top card in place and the next two straight behind it, smaller and raised", () => {
    expect(stackStyle(0, true).transform).toBeUndefined();
    expect(stackStyle(1, true).transform).not.toContain("rotate");
    expect(stackStyle(2, true).transform).toBe("translateY(-6.4%) scale(0.9)");
    expect(stackStyle(2, true).opacity).toBe(1);
    expect(stackStyle(3, true).opacity).toBe(0);
  });

  it("grows the next card into place as the top one is dragged away, and stacks them in order", () => {
    expect(stackStyle(1, true).transform).toContain("var(--turn, 0)");
    const z = [0, 1, 2, 3].map((d) => Number(stackStyle(d, true).zIndex));
    expect(z).toEqual([...z].sort((a, b) => b - a));
  });

  it("glides between places unless motion is reduced", () => {
    expect(stackStyle(2, false).transition).toMatch(/^transform/);
    expect(stackStyle(2, true).transition).toBeUndefined();
  });
});
