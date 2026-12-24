/**
 * D69: a company's colour, read from its logo's pixels, for the card behind it: Snapchat yellow,
 * Airbnb red, a white tile stays white, a black mark goes dark. Runs in the browser on the logo
 * Evok already shows, so nothing extra is fetched or sent anywhere.
 */

export type Brand = { color: string; light: boolean };

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Relative brightness, 0 (black) to 1 (white). */
function luminance(r: number, g: number, b: number): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Picks the brand colour from RGBA pixels (`size` × `size`). The most common vivid colour wins
 * when the logo has a real amount of one; a black-and-white logo takes its tile's colour (the
 * corners), or the mark's own colour when the tile is see-through.
 */
export function brandColor(data: Uint8ClampedArray, size: number): Brand | null {
  const vivid = new Map<number, { n: number; r: number; g: number; b: number }>();
  const plain = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0;
  let vividCount = 0;
  const add = (m: typeof vivid, key: number, r: number, g: number, b: number) => {
    const e = m.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    m.set(key, e);
  };
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 128) continue;
    opaque++;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    // Colourful enough to be "the brand", not a grey, a near-black or a near-white.
    if (max - min > 60 && max > 50) {
      vividCount++;
      add(vivid, key, r, g, b);
    } else add(plain, key, r, g, b);
  }
  if (opaque === 0) return null;
  const top = (m: typeof vivid) => [...m.values()].sort((x, y) => y.n - x.n)[0];
  const done = (e: { n: number; r: number; g: number; b: number }) => {
    const [r, g, b] = [e.r / e.n, e.g / e.n, e.b / e.n];
    return { color: hex(r, g, b), light: luminance(r, g, b) > 0.5 };
  };

  if (vividCount / opaque > 0.06) return done(top(vivid)!);

  // Black and white: the tile's colour if the corners are solid, else the mark's.
  const at = (x: number, y: number) => (y * size + x) * 4;
  const corners = [at(0, 0), at(size - 1, 0), at(0, size - 1), at(size - 1, size - 1)].filter((i) => data[i + 3] >= 128);
  if (corners.length >= 3) {
    const sum = corners.reduce((s, i) => ({ n: s.n + 1, r: s.r + data[i], g: s.g + data[i + 1], b: s.b + data[i + 2] }), { n: 0, r: 0, g: 0, b: 0 });
    return done(sum);
  }
  const mark = top(plain);
  return mark ? done(mark) : null;
}

/** The card cover for a brand colour: mostly the colour itself, a little deeper at the bottom. */
export function brandCover(b: Brand): string {
  const c = b.color;
  return b.light
    ? `linear-gradient(160deg, ${c} 0%, ${c} 45%, color-mix(in srgb, ${c} 88%, #000) 100%)`
    : `linear-gradient(160deg, color-mix(in srgb, ${c} 92%, #fff) 0%, ${c} 45%, color-mix(in srgb, ${c} 70%, #000) 100%)`;
}
