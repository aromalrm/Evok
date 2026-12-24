import "server-only";
import { toPreview } from "./sanitize";
import type { ThreadMessage } from "./threads";

/** Under Vercel's 4.5 MB response limit, with room for JSON escaping. */
export const THREAD_BUDGET_BYTES = 3_000_000;
const SHORT_TEXT = 20_000;

/**
 * D70: emails come whole, but a long thread of big newsletters could pass the hosting's response
 * limit and not open at all. The newest messages come first and whole; an older one that doesn't
 * fit is shown as shortened plain text, marked so the viewer can say so.
 */
export function fitThread<T extends ThreadMessage>(messages: T[], budget = THREAD_BUDGET_BYTES): T[] {
  let left = budget;
  const size = (s: string | null) => (s ? Buffer.byteLength(s) : 0);
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    const whole = size(m.html) + size(m.text);
    if (whole <= left) {
      left -= whole;
      continue;
    }
    let text = m.text ?? (m.html ? toPreview(null, m.html, SHORT_TEXT) : null);
    if (text && text.length > SHORT_TEXT) text = `${text.slice(0, SHORT_TEXT).trimEnd()}…`;
    left = Math.max(0, left - size(text));
    out[i] = { ...m, html: null, text, shortened: true };
  }
  return out;
}
