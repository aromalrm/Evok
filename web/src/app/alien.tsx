"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { POSES, type PoseName } from "./alien-poses";

/**
 * D78/D112: Evok's mascot, a pixel-art alien in Evok red wearing an ink hoodie (Evok's own drawing).
 * Moods: "idle" blinks now and then, "listening" bounces and glows with the voice (`level`, 0 to
 * 1) and opens its mouth, "thinking" wiggles its antenna while Evok writes. With reduced motion
 * it stays still (styles in globals.css).
 * D114 actions: "sleeping" (eyes shut, z's drift up), "dancing" (two frames, bopping), "waving",
 * "celebrating" (arms up, confetti falls), "surprised" (wide eyes, a hop), "oops" (sad, a tear).
 */
export type AlienMood =
  | "idle"
  | "listening"
  | "thinking"
  // D114: the alien's actions.
  | "sleeping"
  | "dancing"
  | "waving"
  | "celebrating"
  | "surprised"
  | "oops";

export function Alien({
  mood = "idle",
  level = 0,
  pose = "head",
  className = "",
}: {
  mood?: AlienMood;
  level?: number;
  /** D112: "head" for small spots such as buttons, "full" for the whole figure in its hoodie. */
  pose?: AlienPose;
  className?: string;
}) {
  return <HoodieAlien mood={mood} level={level} pose={pose} className={className} />;
}

/**
 * D78: the round reply button: the alien on a dark disc. Tap it to open the reply bubble.
 * It stops the pointer from reaching the card, so a tap never starts a swipe.
 */
export function AlienButton({
  onClick,
  size = "md",
  label = "Reply",
  mood = "idle",
  className = "",
}: {
  onClick: () => void;
  size?: "md" | "lg";
  label?: string;
  mood?: AlienMood;
  className?: string;
}) {
  const box = size === "lg" ? "h-16 w-16" : "h-11 w-11";
  const art = size === "lg" ? "h-[3.6rem] w-[3.6rem]" : "h-10 w-10";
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
      // D95/D105: just the alien, no circle and no outline; a soft shadow keeps it visible on any card.
      className={`grid ${box} shrink-0 place-items-center rounded-full text-cherry transition-transform hover:scale-110 active:scale-95 ${className}`}
    >
      <Alien mood={mood} className={`alien-solo ${art}`} />
    </button>
  );
}

// --- D80: the floating alien can be dragged anywhere ------------------------------------------

const POS_KEY = "evok:alien-pos";
/** Where it was left, as a share of the screen (0 to 1), so it keeps its place when the screen turns. */
type Spot = { x: number; y: number };
const MARGIN = 8;
/** The floating button is h-16 w-16 (D105). */
const SIZE = 64;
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
  mood = "idle",
  place,
}: {
  onClick: () => void;
  label?: string;
  mood?: AlienMood;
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

  const size = SIZE;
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
      <AlienButton size="lg" label={label} mood={mood} onClick={onClick} />
    </div>
  );
}

// --- D112/D114: the hoodie alien and its poses, Evok's own drawing ------------------------------

/**
 * Each pose is a 34 x 30 grid (alien-poses.ts). "#" body, "h" lit body, "s" body in shadow, "e" eyes,
 * "g" glints, "a" antenna stalks, "o" glowing tips, "m" mouth, "M" inside an open mouth, "T" teeth,
 * "H" hoodie, "D" hoodie fold, "W" drawstrings; extras: "t" tear, "z" sleep, "n" music note,
 * "w" wave lines, "!" surprise, "1"-"3" confetti. The figure's own columns start at x 4.
 */
type Cell = { x: number; y: number; c: string };
const OX = 4;

/** What to draw for a mood: the calm moods share the resting pose. */
function poseFor(mood: AlienMood): PoseName {
  return mood === "idle" || mood === "listening" || mood === "thinking" ? "resting" : mood === "dancing" ? "dancing" : mood;
}

/** "head" keeps the head, antennae and any tear only (the figure's x 5 to 19, rows 0 to 18), for small spots. */
function cellsOf(pose: PoseName, view: AlienPose): Cell[] {
  const all = POSES[pose].flatMap((row, y) => [...row].map((c, x) => ({ c, x, y })));
  const kept = all.filter((p) => p.c !== ".");
  return view === "head" ? kept.filter((p) => p.x - OX >= 5 && p.x - OX <= 19 && p.y <= 18 && !"HDWznw!123".includes(p.c)) : kept;
}
const CACHE = new Map<string, Cell[]>();
function cells(pose: PoseName, view: AlienPose) {
  const k = `${pose}:${view}`;
  let v = CACHE.get(k);
  if (!v) CACHE.set(k, (v = cellsOf(pose, view)));
  return v;
}

/** Square-ish frames so the head and the whole figure both sit centred in their box. */
const VIEW = { head: `${OX + 2.5} -0.5 20 20`, full: "-0.5 -1 35 32" };

export type AlienPose = "head" | "full";

const FILL: Record<string, { fill: string; opacity?: number }> = {
  e: { fill: "#12040a" },
  g: { fill: "#fff" },
  m: { fill: "#16060a" },
  M: { fill: "#7a0a1e" },
  T: { fill: "#fff" },
  H: { fill: "#2c2c34" },
  D: { fill: "#1b1b21" },
  W: { fill: "#fff" },
  t: { fill: "#7cc8ff" },
  z: { fill: "#ff8aa3" },
  n: { fill: "#ff8aa3" },
  w: { fill: "#ff8aa3" },
  "!": { fill: "#ffc400" },
  "1": { fill: "#ffc400" },
  "2": { fill: "#ff8aa3" },
  "3": { fill: "#7cc8ff" },
};

function Px({ c, fill, opacity }: { c: { x: number; y: number }; fill: string; opacity?: number }) {
  return <rect x={c.x} y={c.y} width="1" height="1" fill={fill} opacity={opacity} />;
}

/** One pose: body in currentColor with light and shade, then each colour on top. */
function Figure({ pose, view, open, mood }: { pose: PoseName; view: AlienPose; open: number; mood: AlienMood }) {
  const k = cells(pose, view);
  const of = (chars: string) => k.filter((p) => chars.includes(p.c));
  const extra = (chars: string, className: string) =>
    of(chars).map((p, i) => (
      <g key={`${p.c}${p.x}-${p.y}`} className={className} style={{ ["--i" as string]: i % 4 }}>
        <Px c={p} fill={FILL[p.c].fill} />
      </g>
    ));
  return (
    <>
      <g className="alien-antennae">
        {of("a").map((c) => (
          <Px key={`a${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {of("o").map((c) => (
          <g key={`o${c.x}-${c.y}`} className="alien-tip">
            <Px c={c} fill="currentColor" />
            <Px c={c} fill="#fff" opacity={0.45} />
          </g>
        ))}
      </g>
      <g className="alien-body">
        {of("#hsegmMT").map((c) => (
          <Px key={`b${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {of("h").map((c) => (
          <Px key={`h${c.x}-${c.y}`} c={c} fill="#fff" opacity={0.3} />
        ))}
        {of("s").map((c) => (
          <Px key={`s${c.x}-${c.y}`} c={c} fill="#000" opacity={0.28} />
        ))}
        {/* The smile; while listening it becomes a mouth that opens with the voice. */}
        {mood === "listening" ? (
          <rect x={11 + OX} y={15.6} width="3" height={0.5 + open * 1.4} fill="#16060a" />
        ) : (
          of("mMT").map((c) => <Px key={`m${c.x}-${c.y}`} c={c} fill={FILL[c.c].fill} />)
        )}
        {of("HDW").map((c) => (
          <Px key={`${c.c}${c.x}-${c.y}`} c={c} fill={FILL[c.c].fill} />
        ))}
        <g className="alien-eyes">
          {of("eg").map((c) => (
            <Px key={`e${c.x}-${c.y}`} c={c} fill={FILL[c.c].fill} />
          ))}
        </g>
      </g>
      {extra("t", "alien-tear")}
      {extra("z", "alien-z")}
      {extra("n", "alien-note")}
      {extra("w", "alien-wave")}
      {extra("!", "alien-bang")}
      {extra("123", "alien-confetti")}
    </>
  );
}

function HoodieAlien({
  mood,
  level,
  pose: view,
  className,
}: {
  mood: AlienMood;
  level: number;
  pose: AlienPose;
  className: string;
}) {
  const open = mood === "listening" ? Math.min(1, Math.max(0, level)) : 0;
  const pose = poseFor(mood);
  return (
    <svg
      viewBox={VIEW[view]}
      aria-hidden
      shapeRendering="crispEdges"
      className={`alien alien-hoodie alien-${mood} ${className}`}
      style={{ ["--alien-level" as string]: open }}
    >
      {mood === "dancing" ? (
        <>
          {/* D114: two frames, swapped in step by CSS: a bop from one side to the other. */}
          <g className="alien-frame-a">
            <Figure pose="dancing" view={view} open={0} mood={mood} />
          </g>
          <g className="alien-frame-b">
            <Figure pose="dancing2" view={view} open={0} mood={mood} />
          </g>
        </>
      ) : (
        <g className="alien-figure">
          <Figure pose={pose} view={view} open={open} mood={mood} />
        </g>
      )}
    </svg>
  );
}
