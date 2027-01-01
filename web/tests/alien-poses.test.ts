import { describe, expect, it } from "vitest";
import { POSES } from "@/app/alien-poses";

describe("mascot poses (D114)", () => {
  it("has all eight poses, each a 34 x 30 grid of known pixels", () => {
    expect(Object.keys(POSES).sort()).toEqual(["celebrating", "dancing", "dancing2", "oops", "resting", "sleeping", "surprised", "waving"]);
    for (const [name, rows] of Object.entries(POSES)) {
      expect(rows, name).toHaveLength(30);
      for (const row of rows) expect(row, name).toMatch(/^[.#hsegamMoTHDWtznw!123]{34}$/);
    }
  });

  it("keeps the same head in every pose (only the face changes)", () => {
    // Row 7 is the widest part of the head, above the eyes: the same in every standing pose.
    const heads = Object.entries(POSES).filter(([n]) => n !== "dancing2").map(([, r]) => r[7].slice(4, 23));
    expect(new Set(heads).size).toBe(1);
  });
});
