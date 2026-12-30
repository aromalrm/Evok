import type { Sleep } from "./fetch";

/**
 * D97: Gmail's "units per minute per user" (6,000 here) is enforced over short windows, about
 * 100 units a second per user, not over the whole minute. A catch-up after a pause sent ~65 thread
 * fetches (650 units) within a second or two and was refused every time. So each inbox's calls are
 * spaced out on this server to UNITS_PER_SECOND, with a small burst allowance for snappy screens.
 */
export const UNITS_PER_SECOND = 80;
/** Up to this much quota can go at once (one folder page's first few threads). */
export const BURST_UNITS = 40;

const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFree = new Map<string, number>();

export type Pace = (units: number) => Promise<void>;

/** One pacer per inbox; every GmailClient for the same inbox on this server shares its lane. */
export function pacer(
  key: string,
  opts: { sleep?: Sleep; now?: () => number } = {},
): Pace {
  const sleep = opts.sleep ?? realSleep;
  const now = opts.now ?? Date.now;
  const burstMs = (BURST_UNITS / UNITS_PER_SECOND) * 1000;
  return async (units) => {
    // A leaky bucket (GCRA): each call books its share of time on the inbox's lane; a call may
    // run up to `burstMs` ahead of its booking, so a few go at once after a quiet spell.
    const t = now();
    const booked = Math.max(nextFree.get(key) ?? 0, t);
    if (nextFree.size > 5000) nextFree.clear(); // a long-lived server never grows this without bound
    nextFree.set(key, booked + (units / UNITS_PER_SECOND) * 1000);
    const wait = booked - burstMs - t;
    if (wait > 0) await sleep(wait);
  };
}

/** Tests only: forget every lane. */
export function resetPace() {
  nextFree.clear();
}
