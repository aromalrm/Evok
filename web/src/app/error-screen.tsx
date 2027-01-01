import { WORDMARK_PATH } from "@/lib/wordmark";
import { Alien } from "./alien";

/** 5 x 7 pixel digits, in the blocky style of the wordmark, for the giant faint code behind. */
const GLYPHS: Record<string, string[]> = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
};

function PixelCode({ code }: { code: string }) {
  const chars = [...code].filter((c) => GLYPHS[c]);
  const width = chars.length * 6 - 1;
  return (
    <svg
      viewBox={`0 0 ${width} 7`}
      shapeRendering="crispEdges"
      fill="currentColor"
      className="h-full w-auto max-w-none"
      aria-hidden
    >
      {chars.flatMap((c, i) =>
        GLYPHS[c].flatMap((row, y) =>
          [...row].map((p, x) =>
            p === "#" ? (
              <rect
                key={`${i}-${x}-${y}`}
                x={i * 6 + x}
                y={y}
                width="1"
                height="1"
              />
            ) : null,
          ),
        ),
      )}
    </svg>
  );
}

/**
 * D93: how Evok shows a whole-page error (page not found, something broke, the app could not
 * start): full cherry, a giant faint pixel code behind, the alien in a white badge, one clear line
 * and a way back. Server-safe; pass `action` for a client button such as "Try again".
 */
export function ErrorScreen({
  code = "",
  title,
  message,
  action,
  homeLabel = "Back to Evok",
  reference,
}: {
  code?: string;
  title: string;
  message: string;
  action?: React.ReactNode;
  homeLabel?: string | null;
  /** A support reference (Next.js error digest), never the error's text. */
  reference?: string;
}) {
  return (
    <main className="relative isolate flex min-h-dvh w-full flex-1 flex-col overflow-hidden bg-cherry text-white">
      {code && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center text-white/[0.07]"
        >
          <div className="h-[36vh] sm:h-[62vh] sm:max-h-[52rem]">
            <PixelCode code={code} />
          </div>
        </div>
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_50%_45%,rgb(255_255_255/0.12),transparent_70%)]"
      />

      {/* A full page load on purpose: after an error the app should start fresh. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/"
        className="absolute left-5 top-5 rounded-lg px-1 text-[1.4rem] font-black tracking-tight text-white/90 outline-offset-4 hover:text-white sm:left-8 sm:top-7"
        aria-label="Evok home"
      >
        <svg
          role="img"
          aria-label="Evok"
          viewBox="0 0 27 8"
          shapeRendering="crispEdges"
          style={{ height: "0.9em", width: "auto" }}
          fill="currentColor"
        >
          <path d={WORDMARK_PATH} />
        </svg>
      </a>

      <div className="m-auto flex max-w-xl flex-col items-center px-6 py-24 text-center">
        <span className="grid h-16 w-16 animate-[float_3.2s_ease-in-out_infinite] place-items-center rounded-[1.2rem] bg-white text-cherry shadow-[0_18px_40px_-12px_rgb(0_0_0/0.35)] motion-reduce:animate-none">
          <Alien mood="oops" className="h-9 w-9" />
        </span>
        <h1 className="mt-8 text-[clamp(2.6rem,7vw,4.5rem)] font-bold leading-[1.02] tracking-[-0.045em]">
          {title}
        </h1>
        <p className="mt-4 max-w-md text-[clamp(1.05rem,2.2vw,1.25rem)] leading-relaxed text-white/85">
          {message}
        </p>
        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          {action}
          {homeLabel && (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- a full page load after an error, so the app starts fresh
            <a
              href="/"
              className={`rounded-full px-6 py-3 text-[0.9375rem] font-semibold transition hover:-translate-y-0.5 active:translate-y-0 ${
                action
                  ? "bg-white/10 text-white ring-1 ring-white/40 hover:bg-white/20"
                  : "bg-white text-cherry-deep shadow-lg shadow-black/15 hover:bg-white"
              }`}
            >
              {homeLabel}
            </a>
          )}
        </div>
        {reference && (
          <p className="mt-8 font-mono text-[0.75rem] text-white/55">
            Reference: {reference}
          </p>
        )}
      </div>
    </main>
  );
}

/** The white pill, for a client action like "Try again". */
export const PILL =
  "rounded-full bg-white px-6 py-3 text-[0.9375rem] font-semibold text-cherry-deep shadow-lg shadow-black/15 transition hover:-translate-y-0.5 active:translate-y-0";
