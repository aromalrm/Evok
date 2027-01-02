import type { Sleep } from "./fetch";

/**
 * D97: Gmail's "units per minute per user" (6,000 here) is enforced over short windows, about
 * 100 units a second per user, not over the whole minute. A catch-up after a pause sent ~65 thread
 * fetches (650 units) within a second or two and was refused every time. So each inbox's calls are
 * spaced out on this server, with a small burst allowance for snappy screens.
 *
 * D122: at 80 a second a catch-up was still refused (about 600 units in 7 s). Screens and
 * background work now have a lane each, so a catch-up never makes a screen wait behind it, and
 * together they stay at 80 a second: 50 for screens, 30 for the background.
 */
export const UNITS_PER_SECOND = 50;
export const BACKGROUND_UNITS_PER_SECOND = 30;
/** Up to this much quota can go at once (one folder page's first few threads). */
export const BURST_UNITS = 40;

const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFree = new Map<string, number>();

export type Pace = (units: number) => Promise<void>;

/**
 * One pacer per inbox lane; every GmailClient for the same inbox and kind on this server shares
 * it. Background lanes run slower and get no burst.
 */
export function pacer(
  key: string,
  opts: { sleep?: Sleep; now?: () => number; kind?: "screen" | "background" } = {},
): Pace {
  const sleep = opts.sleep ?? realSleep;
  const now = opts.now ?? Date.now;
  const background = opts.kind === "background";
  const rate = background ? BACKGROUND_UNITS_PER_SECOND : UNITS_PER_SECOND;
  const burstMs = background ? 0 : (BURST_UNITS / rate) * 1000;
  if (background) key = `${key}:background`;
  return async (units) => {
    // A leaky bucket (GCRA): each call books its share of time on the inbox's lane; a call may
    // run up to `burstMs` ahead of its booking, so a few go at once after a quiet spell.
    const t = now();
    const booked = Math.max(nextFree.get(key) ?? 0, t);
    if (nextFree.size > 5000) nextFree.clear(); // a long-lived server never grows this without bound
    nextFree.set(key, booked + (units / rate) * 1000);
    const wait = booked - burstMs - t;
    if (wait > 0) await sleep(wait);
  };
}

/** Tests only: forget every lane. */
export function resetPace() {
  nextFree.clear();
}
