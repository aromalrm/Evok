import { describe, expect, it } from "vitest";
import { brandColor, brandCover } from "@/lib/brand-color";

const SIZE = 40;
type RGBA = [number, number, number, number];
/** A logo: `tile` everywhere, `mark` in a centred square covering `share` of the image. */
function logo(tile: RGBA, mark: RGBA, share = 0.3): Uint8ClampedArray {
  const d = new Uint8ClampedArray(SIZE * SIZE * 4);
  const half = (Math.sqrt(share) * SIZE) / 2;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const inMark = Math.abs(x - SIZE / 2) < half && Math.abs(y - SIZE / 2) < half;
      d.set(inMark ? mark : tile, (y * SIZE + x) * 4);
    }
  return d;
}
const WHITE: RGBA = [255, 255, 255, 255];
const BLACK: RGBA = [24, 23, 23, 255];
const CLEAR: RGBA = [0, 0, 0, 0];

describe("brandColor (D69)", () => {
  it("a yellow tile with a white mark is yellow, and light (dark text)", () => {
    expect(brandColor(logo([255, 252, 0, 255], WHITE), SIZE)).toEqual({ color: "#fffc00", light: true });
  });

  it("a red mark on white takes the red, even as the smaller part", () => {
    expect(brandColor(logo(WHITE, [255, 56, 92, 255], 0.2), SIZE)).toEqual({ color: "#ff385c", light: false });
  });

  it("a black mark on a white tile stays white", () => {
    expect(brandColor(logo(WHITE, BLACK), SIZE)).toEqual({ color: "#ffffff", light: true });
  });

  it("a black mark on a see-through tile goes dark; a white one goes white", () => {
    expect(brandColor(logo(CLEAR, BLACK), SIZE)).toEqual({ color: "#181717", light: false });
    expect(brandColor(logo(CLEAR, WHITE), SIZE)?.light).toBe(true);
  });

  it("a fully see-through image has no colour", () => {
    expect(brandColor(logo(CLEAR, CLEAR), SIZE)).toBeNull();
  });

  it("covers are mostly the brand colour", () => {
    expect(brandCover({ color: "#ff385c", light: false })).toContain("#ff385c 45%");
    expect(brandCover({ color: "#fffc00", light: true })).toMatch(/^linear-gradient\(160deg, #fffc00 0%/);
  });
});
