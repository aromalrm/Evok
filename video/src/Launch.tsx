import React from "react";
import { AbsoluteFill, Html5Audio, staticFile } from "remotion";
import { linearTiming, springTiming, TransitionSeries, type TransitionPresentation } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import { flip } from "@remotion/transitions/flip";
import { Hook, Logo, Swipe, Ranking, Voice, Tasks, Search, Montage, End } from "./scenes";

/** Scene lengths in frames at 30 fps, and the transition between each. */
export const SCENES = [
  { C: Hook, d: 80 },
  { C: Logo, d: 80 },
  { C: Swipe, d: 160 },
  { C: Ranking, d: 140 },
  { C: Voice, d: 150 },
  { C: Tasks, d: 125 },
  { C: Search, d: 125 },
  { C: Montage, d: 108 },
  { C: End, d: 110 },
] as const;
export const T = 14;
export const TOTAL = SCENES.reduce((n, s) => n + s.d, 0) - T * (SCENES.length - 1);

const timing = () => springTiming({ config: { damping: 200 }, durationInFrames: T });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const presentations: (() => TransitionPresentation<any>)[] = [
  () => fade(),
  () => slide({ direction: "from-bottom" }),
  () => wipe({ direction: "from-right" }),
  () => slide({ direction: "from-right" }),
  () => flip({ direction: "from-left" }),
  () => slide({ direction: "from-bottom" }),
  () => wipe({ direction: "from-left" }),
  () => fade(),
];

export const Launch: React.FC = () => (
  <AbsoluteFill style={{ background: "#060607" }}>
    {/* Original soundtrack, made by tools/soundtrack.py (no samples, no licences). */}
    <Html5Audio src={staticFile("soundtrack.wav")} />
    <TransitionSeries>
      {SCENES.flatMap(({ C, d }, i) => [
        <TransitionSeries.Sequence key={`s${i}`} durationInFrames={d}>
          <C duration={d} />
        </TransitionSeries.Sequence>,
        ...(i < SCENES.length - 1
          ? [<TransitionSeries.Transition key={`t${i}`} presentation={presentations[i]()} timing={i === 0 || i === 6 ? linearTiming({ durationInFrames: T }) : timing()} />]
          : []),
      ])}
    </TransitionSeries>
  </AbsoluteFill>
);
