// Evok's brand, copied unchanged from the app (web/src/app/onboarding.tsx and alien.tsx).
import React from "react";

export const CHERRY = "#d2042d";
export const CHERRY_DEEP = "#a10022";
export const INK = "#0a0a0b";

const WORDMARK_PATH = "M1 0h5v1h-5zM21 0h2v1h-2zM0 1h6v1h-6zM21 1h2v1h-2zM0 2h2v1h-2zM7 2h2v1h-2zM11 2h2v1h-2zM15 2h4v1h-4zM21 2h2v1h-2zM25 2h2v1h-2zM0 3h5v1h-5zM7 3h2v1h-2zM11 3h2v1h-2zM14 3h6v1h-6zM21 3h2v1h-2zM24 3h3v1h-3zM0 4h5v1h-5zM7 4h2v1h-2zM11 4h2v1h-2zM14 4h2v1h-2zM18 4h2v1h-2zM21 4h4v1h-4zM0 5h2v1h-2zM8 5h4v1h-4zM14 5h2v1h-2zM18 5h2v1h-2zM21 5h4v1h-4zM0 6h6v1h-6zM8 6h4v1h-4zM14 6h6v1h-6zM21 6h2v1h-2zM24 6h3v1h-3zM1 7h5v1h-5zM9 7h2v1h-2zM15 7h4v1h-4zM21 7h2v1h-2zM25 7h2v1h-2z";

export const Wordmark: React.FC<{ height: number; color?: string; style?: React.CSSProperties }> = ({ height, color = CHERRY, style }) => (
  <svg viewBox="0 0 27 8" shapeRendering="crispEdges" style={{ height, width: "auto", ...style }} fill={color}>
    <path d={WORDMARK_PATH} />
  </svg>
);

/** The wordmark's pixels as rectangles (parsed from its path), so they can fly in one by one. */
export const WORDMARK_RECTS: { x: number; y: number; w: number }[] = [...WORDMARK_PATH.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((m) => ({
  x: Number(m[1]),
  y: Number(m[2]),
  w: Number(m[3]),
}));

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
const ANTENNA = cells("a");
const EYES = cells("e");
const MOUTH = cells("m")[0];

/** The alien as drawn in the app. `blink` > 0.5 closes the eyes; `mouth` 0..1 opens the mouth. */
export const Alien: React.FC<{ size: number; blink?: number; mouth?: number; antenna?: number; color?: string }> = ({ size, blink = 0, mouth = 0, antenna = 0, color = CHERRY }) => (
  <svg viewBox="-0.5 -0.5 12 11" width={size} height={(size * 11) / 12} shapeRendering="crispEdges">
    <g transform={`rotate(${antenna} 5.5 3)`}>
      {ANTENNA.map((c) => (
        <rect key={`a${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill={color} />
      ))}
    </g>
    {BODY.map((c) => (
      <rect key={`b${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill={color} />
    ))}
    <rect x={MOUTH.x} y={MOUTH.y} width="1" height="1" fill={color} />
    <rect x={MOUTH.x} y={MOUTH.y + 0.5 - mouth * 0.45} width="1" height={0.1 + mouth * 0.9} fill="#16060a" opacity={mouth > 0.02 ? 1 : 0} />
    {EYES.map((c) =>
      blink > 0.5 ? (
        c.y === 6 ? <rect key={`e${c.x}`} x={c.x} y={6.4} width="1" height="0.2" fill="#fff" /> : null
      ) : (
        <rect key={`e${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="#fff" />
      ),
    )}
  </svg>
);
