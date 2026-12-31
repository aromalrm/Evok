"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePreview } from "@/lib/preview-flag";

/**
 * D78: Evok's reply button mascot, a small pixel-art alien in Evok red (Evok's own drawing).
 * Moods: "idle" blinks now and then, "listening" bounces and glows with the voice (`level`, 0 to
 * 1) and opens its mouth, "thinking" wiggles its antenna while Evok writes. With reduced motion
 * it stays still (styles in globals.css).
 */
export type AlienMood = "idle" | "listening" | "thinking";

// An 11 × 10 grid: "#" body, "a" antenna, "e" eyes (white), "m" mouth. A round alien with one
// antenna, big eyes and two feet: Evok's own shape, not a game character.
const SPRITE = [
  ".....a.....",
  "....aaa....",
  ".....a.....",
  "...#####...",
  ".#########.",
  "##eee#eee##",
  "##eee#eee##",
  ".####m####.",
  "..#######..",
  "...#...#...",
];

const cells = (want: string) =>
  SPRITE.flatMap((row, y) =>
    [...row].map((c, x) => (c === want ? { x, y } : null)),
  ).filter((c): c is { x: number; y: number } => c !== null);
const BODY = cells("#");
const ANTENNAE = cells("a");
const EYES = cells("e");
const [MOUTH] = cells("m");

export function Alien({
  mood = "idle",
  level = 0,
  className = "",
}: {
  mood?: AlienMood;
  level?: number;
  className?: string;
}) {
  // D105 (preview, ?alien=next): the bigger, shaded alien with no white outline.
  const next = usePreview("alien");
  if (next) return <AlienV2 mood={mood} level={level} className={className} />;
  const open = mood === "listening" ? Math.min(1, Math.max(0, level)) : 0;
  return (
    <svg
      viewBox="-0.5 -0.5 12 11"
      aria-hidden
      shapeRendering="crispEdges"
      className={`alien alien-${mood} ${className}`}
      style={{ ["--alien-level" as string]: open }}
    >
      <g className="alien-antennae">
        {ANTENNAE.map((c) => (
          <rect
            key={`a${c.x}-${c.y}`}
            x={c.x}
            y={c.y}
            width="1"
            height="1"
            fill="currentColor"
          />
        ))}
      </g>
      <g className="alien-body">
        {BODY.map((c) => (
          <rect
            key={`b${c.x}-${c.y}`}
            x={c.x}
            y={c.y}
            width="1"
            height="1"
            fill="currentColor"
          />
        ))}
        <rect
          x={MOUTH.x}
          y={MOUTH.y}
          width="1"
          height="1"
          fill="currentColor"
        />
        {/* The mouth: a dark slot that opens with the voice. */}
        <rect
          x={MOUTH.x}
          y={MOUTH.y + 0.5 - open * 0.45}
          width="1"
          height={0.1 + open * 0.9}
          fill="#16060a"
          opacity={mood === "listening" ? 1 : 0}
        />
        <g className="alien-eyes">
          {EYES.map((c) => (
            <rect
              key={`e${c.x}-${c.y}`}
              x={c.x}
              y={c.y}
              width="1"
              height="1"
              fill="#fff"
            />
          ))}
          {/* Pupils, looking slightly down and in. */}
          <rect x="4" y="6" width="1" height="1" fill="#16060a" />
          <rect x="6" y="6" width="1" height="1" fill="#16060a" />
        </g>
      </g>
    </svg>
  );
}

/**
 * D78: the round reply button: the alien on a dark disc. Tap it to open the reply bubble.
 * It stops the pointer from reaching the card, so a tap never starts a swipe.
 */
export function AlienButton({
  onClick,
  size = "md",
  label = "Reply",
  className = "",
}: {
  onClick: () => void;
  size?: "md" | "lg";
  label?: string;
  className?: string;
}) {
  const next = usePreview("alien");
  const box = size === "lg" ? (next ? "h-16 w-16" : "h-14 w-14") : "h-11 w-11";
  const art = size === "lg" ? (next ? "h-[3.6rem] w-[3.6rem]" : "h-11 w-11") : next ? "h-10 w-10" : "h-8 w-8";
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label === "Reply" ? "Reply (R): type or talk" : label}
      // D95: just the alien, no circle behind it; a thin white outline keeps it visible on any card.
      className={`grid ${box} shrink-0 place-items-center rounded-full text-cherry transition-transform hover:scale-110 active:scale-95 ${className}`}
    >
      <Alien className={`alien-solo ${art}`} />
    </button>
  );
}

// --- D80: the floating alien can be dragged anywhere ------------------------------------------

const POS_KEY = "evok:alien-pos";
/** Where it was left, as a share of the screen (0 to 1), so it keeps its place when the screen turns. */
type Spot = { x: number; y: number };
const MARGIN = 8;
/** The floating button is h-14 w-14 (h-16 w-16 with the D105 alien). */
const SIZE = 56;
const SIZE_V2 = 64;
/** A press that moves less than this is a tap, not a drag. */
const DRAG_START = 6;

function parseSpot(raw: string | null): Spot | null {
  try {
    const v = JSON.parse(raw ?? "null");
    return v && typeof v.x === "number" && typeof v.y === "number"
      ? { x: Math.min(1, Math.max(0, v.x)), y: Math.min(1, Math.max(0, v.y)) }
      : null;
  } catch {
    return null;
  }
}

/** Every floating alien on the page (inbox and open email) follows the same saved spot. */
const listeners = new Set<() => void>();
let memory: string | null = null;
const spotStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  get(): string | null {
    try {
      return localStorage.getItem(POS_KEY) ?? memory;
    } catch {
      return memory;
    }
  },
  save(s: Spot) {
    memory = JSON.stringify(s);
    try {
      localStorage.setItem(POS_KEY, memory);
    } catch {
      /* private mode: kept for this visit only */
    }
    listeners.forEach((l) => l());
  },
};

function useSpot() {
  const raw = useSyncExternalStore(
    spotStore.subscribe,
    spotStore.get,
    () => null,
  );
  return useMemo(() => parseSpot(raw), [raw]);
}

/** Keeps a point for the button's top-left corner on screen. */
function clampTo(px: number, py: number, size: number) {
  return {
    left: Math.min(Math.max(MARGIN, px), window.innerWidth - size - MARGIN),
    top: Math.min(Math.max(MARGIN, py), window.innerHeight - size - MARGIN),
  };
}

/**
 * The alien floating over the app (D79). Drag it anywhere and it stays there (D80); a tap still
 * opens it. Until it's moved it sits at `place` (bottom right).
 */
export function FloatingAlien({
  onClick,
  label = "Reply",
  place,
}: {
  onClick: () => void;
  label?: string;
  place: string;
}) {
  const spot = useSpot();
  const [drag, setDrag] = useState<{ left: number; top: number } | null>(null);
  const [, setSize] = useState(0);
  const moved = useRef(false);

  // Keep it on screen when the window changes size or the phone turns.
  useEffect(() => {
    const on = () => setSize(window.innerWidth * 10000 + window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  const size = usePreview("alien") ? SIZE_V2 : SIZE;
  const at =
    drag ??
    (spot && typeof window !== "undefined"
      ? clampTo(
          spot.x * (window.innerWidth - size),
          spot.y * (window.innerHeight - size),
          size,
        )
      : null);

  return (
    <div
      className={`fixed z-40 touch-none ${at ? "" : place} ${drag ? "scale-110 cursor-grabbing" : "cursor-grab"} transition-transform`}
      style={at ? { left: at.left, top: at.top } : undefined}
      onPointerDownCapture={(e) => {
        if (e.button !== 0) return;
        const r = e.currentTarget.getBoundingClientRect();
        const p = {
          id: e.pointerId,
          dx: e.clientX - r.left,
          dy: e.clientY - r.top,
          x: e.clientX,
          y: e.clientY,
          moved: false,
          last: null as { left: number; top: number } | null,
        };
        moved.current = false;
        // Follow the finger on the whole window, so a quick drag can't slip off the button.
        const move = (ev: PointerEvent) => {
          if (ev.pointerId !== p.id) return;
          if (
            !p.moved &&
            Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < DRAG_START
          )
            return;
          p.moved = true;
          ev.preventDefault();
          p.last = clampTo(ev.clientX - p.dx, ev.clientY - p.dy, size);
          setDrag(p.last);
        };
        const end = (ev: PointerEvent) => {
          if (ev.pointerId !== p.id) return;
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", end);
          window.removeEventListener("pointercancel", end);
          if (p.moved && p.last && ev.type === "pointerup") {
            moved.current = true;
            spotStore.save({
              x: p.last.left / Math.max(1, window.innerWidth - size),
              y: p.last.top / Math.max(1, window.innerHeight - size),
            });
          }
          setDrag(null);
        };
        window.addEventListener("pointermove", move, { passive: false });
        window.addEventListener("pointerup", end);
        window.addEventListener("pointercancel", end);
      }}
      // A drag isn't a tap: don't open the reply when it's let go.
      onClickCapture={(e) => {
        if (!moved.current) return;
        moved.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <AlienButton size="lg" label={label} onClick={onClick} />
    </div>
  );
}

// --- D105 (preview): a bigger, shaded alien, Evok's own drawing ------------------------------

/**
 * A 15 x 15 grid. "#" body, "h" lit body (top left), "s" body in shadow (right and below),
 * "e" eyes (near black), "g" the glint in each eye, "a" antenna stalks, "o" glowing antenna tips,
 * "m" mouth. A domed head with big slanted eyes, two antennae and short legs. Flat, chunky pixels;
 * the shape is Evok's own.
 */
const SPRITE_V2 = [
  "..o.........o..",
  "...a.......a...",
  "....a.....a....",
  ".....#####.....",
  "...#hhh####s...",
  "..#hh#######s..",
  ".#h##########s.",
  "#eee#######eees",
  "#egeee###egeees",
  "##eeee###eeee#s",
  ".###ee###ee##s.",
  "..#####m####s..",
  "...########s...",
  "....#####ss....",
  "....##...ss....",
];
const cellsV2 = (want: string) =>
  SPRITE_V2.flatMap((row, y) => [...row].map((c, x) => (c === want ? { x, y } : null))).filter(
    (c): c is { x: number; y: number } => c !== null,
  );
const V2 = {
  body: [...cellsV2("#"), ...cellsV2("h"), ...cellsV2("s")],
  lit: cellsV2("h"),
  shade: cellsV2("s"),
  eyes: cellsV2("e"),
  glints: cellsV2("g"),
  stalks: cellsV2("a"),
  tips: cellsV2("o"),
  mouth: cellsV2("m")[0],
};

function Px({ c, fill, opacity }: { c: { x: number; y: number }; fill: string; opacity?: number }) {
  return <rect x={c.x} y={c.y} width="1" height="1" fill={fill} opacity={opacity} />;
}

function AlienV2({ mood, level, className }: { mood: AlienMood; level: number; className: string }) {
  const open = mood === "listening" ? Math.min(1, Math.max(0, level)) : 0;
  return (
    <svg
      viewBox="-0.5 -0.5 16 16"
      aria-hidden
      shapeRendering="crispEdges"
      className={`alien alien-v2 alien-${mood} ${className}`}
      style={{ ["--alien-level" as string]: open }}
    >
      <g className="alien-antennae">
        {V2.stalks.map((c) => (
          <Px key={`a${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {V2.tips.map((c) => (
          <g key={`o${c.x}-${c.y}`} className="alien-tip">
            <Px c={c} fill="currentColor" />
            <Px c={c} fill="#fff" opacity={0.45} />
          </g>
        ))}
      </g>
      <g className="alien-body">
        {[...V2.body, V2.mouth, ...V2.eyes, ...V2.glints].map((c) => (
          <Px key={`b${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {V2.lit.map((c) => (
          <Px key={`h${c.x}-${c.y}`} c={c} fill="#fff" opacity={0.3} />
        ))}
        {V2.shade.map((c) => (
          <Px key={`s${c.x}-${c.y}`} c={c} fill="#000" opacity={0.28} />
        ))}
        {/* The mouth: a dark slot that opens with the voice. */}
        <rect x={V2.mouth.x} y={V2.mouth.y + 0.5 - open * 0.45} width="1" height={0.1 + open * 0.9} fill="#16060a" opacity={mood === "listening" ? 1 : 0} />
        <g className="alien-eyes">
          {V2.eyes.map((c) => (
            <Px key={`e${c.x}-${c.y}`} c={c} fill="#12040a" />
          ))}
          {V2.glints.map((c) => (
            <Px key={`g${c.x}-${c.y}`} c={c} fill="#fff" />
          ))}
        </g>
      </g>
    </svg>
  );
}
