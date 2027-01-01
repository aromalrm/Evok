"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/**
 * D78/D112: Evok's mascot, a pixel-art alien in Evok red wearing an ink hoodie (Evok's own drawing).
 * Moods: "idle" blinks now and then, "listening" bounces and glows with the voice (`level`, 0 to
 * 1) and opens its mouth, "thinking" wiggles its antenna while Evok writes. With reduced motion
 * it stays still (styles in globals.css).
 */
export type AlienMood = "idle" | "listening" | "thinking";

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
  className = "",
}: {
  onClick: () => void;
  size?: "md" | "lg";
  label?: string;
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
      <Alien className={`alien-solo ${art}`} />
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
      <AlienButton size="lg" label={label} onClick={onClick} />
    </div>
  );
}

// --- D112: the hoodie alien, Evok's own drawing --------------------------------------

/**
 * A 26 x 30 grid. "#" body, "h" lit body (top left), "s" body in shadow, "e" eyes (near black),
 * "g" the glint in each eye, "a" antenna stalks, "o" glowing antenna tips, "m" the smile,
 * "H" hoodie, "D" hoodie fold and pocket, "W" drawstrings. A big head with almond eyes, a
 * peace sign and one hand in its pocket. The shape is Evok's own.
 */
const SPRITE = [
  "......oo.........oo.......",
  "......oo.........oo.......",
  "........a.......a.........",
  ".........a.....a..........",
  "..........a...a...........",
  ".........######s..........",
  ".......##hhh#####s........",
  "......##hh########s.......",
  ".....##h##########ss#...#.",
  ".....#h###########ss#...#.",
  ".....#eeee#####eeees.#.#..",
  ".....#egeee###eeeges.#.#..",
  ".....##eeeee#eeeeess.#.#..",
  "......##eee###eee#s..###..",
  ".......##########s...###..",
  "........##m###m#s....DDD..",
  ".........##mmm#s.....HH...",
  "..........####s......HH...",
  "...........###......HH....",
  ".......HHDDDDDDDHH.HH.....",
  "....HHHHHHWHHHWHHHDHD.....",
  "....HHHHHHWHHHWHHHDD......",
  "....HHHHHHHHHHHHHHD.......",
  "....HHHHDDDDDDDDDHD.......",
  "....HHHHDHHHHHHHDHD.......",
  "....##HHHHHHHHHHHHD.......",
  ".......HHHHHHHHHHD........",
  ".........##...##..........",
  ".........##...##..........",
  "........###...###.........",
];

type Cell = { x: number; y: number };
/** "head" keeps the head and antennae only (x 5 to 19, rows 0 to 18), for small spots. */
function spriteCells(pose: AlienPose) {
  const all = SPRITE.flatMap((row, y) => [...row].map((c, x) => ({ c, x, y })));
  const kept = pose === "head" ? all.filter((p) => p.x <= 19 && p.y <= 18 && !"HDW".includes(p.c)) : all;
  const pick = (chars: string): Cell[] => kept.filter((p) => chars.includes(p.c)).map(({ x, y }) => ({ x, y }));
  return {
    body: pick("#hs"),
    lit: pick("h"),
    shade: pick("s"),
    eyes: pick("eg"),
    glints: pick("g"),
    smile: pick("m"),
    stalks: pick("a"),
    tips: pick("o"),
    hoodie: pick("H"),
    fold: pick("D"),
    strings: pick("W"),
  };
}
const CELLS = { head: spriteCells("head"), full: spriteCells("full") };
/** Square-ish frames so the head and the whole figure both sit centred in their box. */
const VIEW = { head: "2.5 -0.5 20 20", full: "-1.5 -0.5 30 30" };

export type AlienPose = "head" | "full";

function Px({ c, fill, opacity }: { c: Cell; fill: string; opacity?: number }) {
  return <rect x={c.x} y={c.y} width="1" height="1" fill={fill} opacity={opacity} />;
}

function HoodieAlien({
  mood,
  level,
  pose,
  className,
}: {
  mood: AlienMood;
  level: number;
  pose: AlienPose;
  className: string;
}) {
  const open = mood === "listening" ? Math.min(1, Math.max(0, level)) : 0;
  const k = CELLS[pose];
  return (
    <svg
      viewBox={VIEW[pose]}
      aria-hidden
      shapeRendering="crispEdges"
      className={`alien alien-hoodie alien-${mood} ${className}`}
      style={{ ["--alien-level" as string]: open }}
    >
      <g className="alien-antennae">
        {k.stalks.map((c) => (
          <Px key={`a${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {k.tips.map((c) => (
          <g key={`o${c.x}-${c.y}`} className="alien-tip">
            <Px c={c} fill="currentColor" />
            <Px c={c} fill="#fff" opacity={0.45} />
          </g>
        ))}
      </g>
      <g className="alien-body">
        {[...k.body, ...k.eyes].map((c) => (
          <Px key={`b${c.x}-${c.y}`} c={c} fill="currentColor" />
        ))}
        {k.lit.map((c) => (
          <Px key={`h${c.x}-${c.y}`} c={c} fill="#fff" opacity={0.3} />
        ))}
        {k.shade.map((c) => (
          <Px key={`s${c.x}-${c.y}`} c={c} fill="#000" opacity={0.28} />
        ))}
        {/* The smile; while listening it becomes a mouth that opens with the voice. */}
        {mood === "listening" ? (
          <rect x={11} y={15.6} width="3" height={0.5 + open * 1.4} fill="#16060a" />
        ) : (
          k.smile.map((c) => <Px key={`m${c.x}-${c.y}`} c={c} fill="#16060a" />)
        )}
        {k.hoodie.map((c) => (
          <Px key={`H${c.x}-${c.y}`} c={c} fill="#2c2c34" />
        ))}
        {k.fold.map((c) => (
          <Px key={`D${c.x}-${c.y}`} c={c} fill="#1b1b21" />
        ))}
        {k.strings.map((c) => (
          <Px key={`W${c.x}-${c.y}`} c={c} fill="#fff" />
        ))}
        <g className="alien-eyes">
          {k.eyes.map((c) => (
            <Px key={`e${c.x}-${c.y}`} c={c} fill="#12040a" />
          ))}
          {k.glints.map((c) => (
            <Px key={`g${c.x}-${c.y}`} c={c} fill="#fff" />
          ))}
        </g>
      </g>
    </svg>
  );
}
