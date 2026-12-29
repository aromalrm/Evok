"use client";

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
  SPRITE.flatMap((row, y) => [...row].map((c, x) => (c === want ? { x, y } : null))).filter((c): c is { x: number; y: number } => c !== null);
const BODY = cells("#");
const ANTENNAE = cells("a");
const EYES = cells("e");
const [MOUTH] = cells("m");

export function Alien({ mood = "idle", level = 0, className = "" }: { mood?: AlienMood; level?: number; className?: string }) {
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
          <rect key={`a${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="currentColor" />
        ))}
      </g>
      <g className="alien-body">
        {BODY.map((c) => (
          <rect key={`b${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="currentColor" />
        ))}
        <rect x={MOUTH.x} y={MOUTH.y} width="1" height="1" fill="currentColor" />
        {/* The mouth: a dark slot that opens with the voice. */}
        <rect x={MOUTH.x} y={MOUTH.y + 0.5 - open * 0.45} width="1" height={0.1 + open * 0.9} fill="#16060a" opacity={mood === "listening" ? 1 : 0} />
        <g className="alien-eyes">
          {EYES.map((c) => (
            <rect key={`e${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="#fff" />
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
  const box = size === "lg" ? "h-14 w-14" : "h-11 w-11";
  const art = size === "lg" ? "h-8 w-8" : "h-6 w-6";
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
      className={`grid ${box} shrink-0 place-items-center rounded-full bg-[#16060a]/85 text-[#ff3358] shadow-[0_10px_28px_-8px_rgb(210_4_45/0.55)] ring-1 ring-white/15 backdrop-blur-md transition-transform hover:scale-105 active:scale-95 ${className}`}
    >
      <Alien className={art} />
    </button>
  );
}
