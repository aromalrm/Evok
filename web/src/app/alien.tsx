"use client";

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
