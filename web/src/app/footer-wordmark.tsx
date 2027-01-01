"use client";

import { useEffect, useRef } from "react";
import { WORDMARK_PATH } from "@/lib/wordmark";

/** Where each letter of the 27 x 8 wordmark starts: E, v, o, k are 6 blocks wide with a 1-block gap. */
const LETTER_X = [0, 7, 14, 21];
/** The colour each letter glows in the beam (from cherry). */
const GLOW = [
  [255, 77, 109],
  [255, 143, 163],
  [255, 46, 87],
  [255, 179, 193],
];
const CHERRY = [210, 4, 45];

/**
 * D90/D92/D112: the landing page's giant wordmark comes alive. As the footer scrolls into view the letters
 * rise in, then a wave sweeps across them from the left: each letter lifts, leans in and glows as it
 * passes, then settles. No mascot flies over them (D112). The letters are the logo's own
 * pixels, unchanged: each letter is drawn from the same path, only moved as a whole.
 */
export function FooterWordmark({
  compact = false,
}: { compact?: boolean } = {}) {
  const box = useRef<HTMLDivElement>(null);
  const letters = useRef<(HTMLSpanElement | null)[]>([]);
  const shown = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The letters rise in, one after another, the first time the footer is seen.
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        shown.current?.setAttribute("data-in", "");
        io.disconnect();
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return () => io.disconnect();

    // D92: no cursor. Each time the footer scrolls into view, a wave sweeps in from the left,
    // across the letters, lifting each one as it passes, then settles past the "k".
    const FLIGHT_MS = 3600;
    let flightAt: number | null = null;
    let pointer: { x: number; y: number } | null = null;
    let pos: { x: number; y: number } | null = null;
    const lift = LETTER_X.map(() => 0);
    let frame = 0;
    let visible = false;

    const tick = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const glyphs = letters.current.map(
        (l) => l?.getBoundingClientRect() ?? null,
      );
      const top = glyphs[0]?.top ?? r.top + r.height / 2;
      const size = Math.max(36, r.width * 0.075);
      const now = performance.now();
      const lineY = top - r.top - size * 1.1;
      pointer = null;
      if (flightAt !== null) {
        const t = (now - flightAt) / FLIGHT_MS;
        if (t < 0) pointer = pos = { x: -size, y: lineY };
        else if (t < 1) {
          const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; // ease in-out
          // From off the left edge to its resting place over the "k", dipping over each letter.
          pointer = {
            x: -size + (r.width * 0.8 + size) * e,
            y: lineY + Math.sin(t * Math.PI * 4) * size * 0.25 * (1 - t),
          };
        } else flightAt = null;
      }
      const target = pointer ?? {
        x: r.width * 0.8,
        y: top - r.top - size * 1.1,
      };
      // Keep it above the letters, so the beam always has somewhere to shine.
      const goal = {
        x: pointer
          ? target.x
          : Math.min(r.width - size / 2, Math.max(size / 2, target.x)),
        y: Math.min(top - r.top - size * 0.6, Math.max(size * 0.6, target.y)),
      };
      pos ??= goal;
      const dx = (goal.x - pos.x) * 0.14;
      pos = { x: pos.x + dx, y: pos.y + (goal.y - pos.y) * 0.14 };
      // How wide the wave reaches (it was the alien's tractor beam before D112).
      const spread = size * (pointer ? 1.25 : 0.9);

      let moving =
        flightAt !== null ||
        Math.abs(goal.x - pos.x) > 0.5 ||
        Math.abs(goal.y - pos.y) > 0.5;
      glyphs.forEach((g, i) => {
        const l = letters.current[i];
        if (!g || !l) return;
        const cx = g.left + g.width / 2 - r.left;
        const reach = spread + g.width * 0.5;
        const near = pointer
          ? Math.max(0, 1 - Math.abs(cx - pos!.x) / reach)
          : 0;
        const want = near * near * (3 - 2 * near); // smoothstep
        lift[i] += (want - lift[i]) * 0.16;
        if (Math.abs(want - lift[i]) > 0.002) moving = true;
        const k = lift[i];
        const lean = (pos!.x - cx) / Math.max(1, reach);
        const [r0, g0, b0] = CHERRY;
        const [r1, g1, b1] = GLOW[i];
        l.style.transform = `translateY(${-k * 16}%) scaleY(${1 + k * 0.08}) rotate(${lean * k * 7}deg)`;
        l.style.color = `rgb(${Math.round(r0 + (r1 - r0) * k)}, ${Math.round(g0 + (g1 - g0) * k)}, ${Math.round(b0 + (b1 - b0) * k)})`;
      });
      // Keep going while the wave or the letters are still moving; once settled, or off screen, nothing runs.
      if (visible && moving) frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!frame && visible) frame = requestAnimationFrame(tick);
    };

    // Fly when the letters are well in view; fly again after the footer has left the screen.
    const view = new IntersectionObserver(
      ([e]) => {
        const was = visible;
        visible = e.isIntersecting;
        if (visible && !was) {
          if (flightAt === null) {
            flightAt = performance.now() + 450; // after the letters have started rising
            pos = null;
          }
          start();
        } else if (!visible && frame) {
          cancelAnimationFrame(frame);
          frame = 0;
          flightAt = null;
        }
      },
      { threshold: 0.45 },
    );
    view.observe(el);
    return () => {
      io.disconnect();
      view.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      ref={box}
      aria-hidden
      className={`relative select-none overflow-hidden px-4 ${compact ? "pt-24 sm:pt-32" : "pt-28 sm:pt-44"}`}
    >
      <div
        ref={shown}
        className="group/in flex justify-center text-[clamp(5rem,22vw,19rem)] leading-none"
      >
        {LETTER_X.map((x, i) => (
          <span
            key={x}
            className="inline-block translate-y-[60%] opacity-0 transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] group-data-[in]/in:translate-y-0 group-data-[in]/in:opacity-100 motion-reduce:translate-y-0 motion-reduce:opacity-100 motion-reduce:transition-none"
            style={{
              transitionDelay: `${i * 90}ms`,
              marginRight: i < 3 ? "0.0975em" : 0,
            }}
          >
            <span
              ref={(n) => void (letters.current[i] = n)}
              className="block origin-bottom text-cherry will-change-transform"
            >
              <svg
                viewBox={`${x} 0 6 8`}
                shapeRendering="crispEdges"
                fill="currentColor"
                style={{ height: "0.78em", width: "0.585em", display: "block" }}
              >
                <path d={WORDMARK_PATH} />
              </svg>
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
