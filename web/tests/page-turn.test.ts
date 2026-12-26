import { describe, expect, it } from "vitest";
import { pageTurn } from "@/lib/swipe";

const at = (dx: number, extra: Partial<{ dragging: boolean; leaving: boolean; side: 1 | -1 }> = {}) =>
  pageTurn(dx, { width: 400, dragging: true, leaving: false, side: 1, ...extra });
const angle = (t: string | undefined) => Number(/rotateY\((-?[\d.]+)deg\)/.exec(t ?? "")?.[1] ?? 0);

describe("page turn (D71)", () => {
  it("is flat at rest and follows the finger while dragging", () => {
    expect(at(0).card.transform).toBeUndefined();
    expect(at(0).turn).toBe(0);
    expect(at(-100).card.transition).toBe("none");
    // The free edge stays under the finger: halfway across is a 60° turn, all the way is 90°.
    expect(Math.abs(angle(at(-200).card.transform))).toBeCloseTo(60, 5);
    expect(Math.abs(angle(at(400).card.transform))).toBeCloseTo(90, 5);
  });

  it("hinges on the edge away from the finger and keeps it on the way back", () => {
    expect(at(-50).card.transformOrigin).toBe("left center");
    expect(at(50).card.transformOrigin).toBe("right center");
    expect(at(-50).side).toBe(-1);
    // Settling back to 0 keeps the last side, so the hinge doesn't jump.
    expect(at(0, { dragging: false, side: -1 }).card.transformOrigin).toBe("left center");
  });

  it("turns away fully once swiped, and settles back with a transition when let go", () => {
    const gone = at(1000, { leaving: true, dragging: false });
    expect(Math.abs(angle(gone.card.transform))).toBe(180);
    expect(gone.turn).toBe(1);
    expect(at(0, { dragging: false }).card.transition).toMatch(/^transform \d+ms/);
  });

  it("shades the page more the further it turns", () => {
    expect(Number(at(-40).shade.opacity)).toBeLessThan(Number(at(-300).shade.opacity));
    expect(Number(at(400).shade.opacity)).toBe(1);
  });
});
