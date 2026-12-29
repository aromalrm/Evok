// Shared pieces for the launch video: background, kinetic text, the phone and Evok's cards.
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig, Easing } from "remotion";
import { loadFont } from "@remotion/google-fonts/Figtree";
import { CHERRY } from "./brand";

export const { fontFamily: FONT } = loadFont("normal", { weights: ["400", "500", "600", "700", "800", "900"], subsets: ["latin"] });

export const ease = Easing.bezier(0.22, 1, 0.36, 1);

/** A spring that starts at `delay` frames. */
export function useSpring(delay = 0, config: { damping?: number; stiffness?: number; mass?: number } = {}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 140, mass: 0.8, ...config } });
}

/** Black stage with a slow cherry glow, a dot grid and a little film grain. */
export const Stage: React.FC<{ children: React.ReactNode; glow?: number; light?: boolean }> = ({ children, glow = 1, light = false }) => {
  const frame = useCurrentFrame();
  const x = 50 + Math.sin(frame / 70) * 12;
  const y = 40 + Math.cos(frame / 90) * 10;
  return (
    <AbsoluteFill style={{ background: light ? "#faf7f8" : "#060607", fontFamily: FONT, color: light ? "#0a0a0b" : "#fff", overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(60% 70% at ${x}% ${y}%, rgba(210,4,45,${(light ? 0.12 : 0.32) * glow}) 0%, rgba(210,4,45,0) 60%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(${light ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.07)"} 1.2px, transparent 1.2px)`,
          backgroundSize: "34px 34px",
          maskImage: "radial-gradient(70% 70% at 50% 50%, black 30%, transparent 80%)",
          WebkitMaskImage: "radial-gradient(70% 70% at 50% 50%, black 30%, transparent 80%)",
        }}
      />
      {children}
    </AbsoluteFill>
  );
};

/** Words that rise in one after another, with a blur that clears. */
export const Words: React.FC<{ text: string; delay?: number; size: number; weight?: number; color?: string; stagger?: number; style?: React.CSSProperties; highlight?: string[] }> = ({
  text,
  delay = 0,
  size,
  weight = 800,
  color,
  stagger = 3,
  style,
  highlight = [],
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.split(" ");
  return (
    <div style={{ fontSize: size, fontWeight: weight, letterSpacing: "-0.045em", lineHeight: 1.02, display: "flex", flexWrap: "wrap", justifyContent: "center", gap: `0 ${size * 0.26}px`, color, ...style }}>
      {words.map((w, i) => {
        const s = spring({ frame: frame - delay - i * stagger, fps, config: { damping: 16, stiffness: 160, mass: 0.7 } });
        const hot = highlight.includes(w.replace(/[.,!?]/g, ""));
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              transform: `translateY(${(1 - s) * size * 0.55}px)`,
              opacity: s,
              filter: `blur(${(1 - s) * 10}px)`,
              color: hot ? CHERRY : undefined,
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
};

/** Fades a whole scene out over its last frames. */
export function useOut(duration: number, length = 10) {
  const frame = useCurrentFrame();
  return interpolate(frame, [duration - length, duration], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

/** A phone: black frame, rounded screen, a small island. Children fill the screen. */
export const Phone: React.FC<{ children: React.ReactNode; width?: number; style?: React.CSSProperties }> = ({ children, width = 430, style }) => {
  const height = width * 2.08;
  return (
    <div
      style={{
        width,
        height,
        borderRadius: width * 0.16,
        padding: width * 0.032,
        background: "linear-gradient(160deg, #2a2a2e, #0b0b0d 40%, #1b1b1f)",
        boxShadow: "0 60px 120px -30px rgba(0,0,0,0.8), 0 0 0 1.5px rgba(255,255,255,0.08) inset, 0 30px 80px -20px rgba(210,4,45,0.35)",
        ...style,
      }}
    >
      <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: width * 0.13, overflow: "hidden", background: "#000", isolation: "isolate", clipPath: `inset(0 round ${width * 0.13}px)` }}>
        {children}
        <div style={{ position: "absolute", top: width * 0.03, left: "50%", width: width * 0.28, height: width * 0.075, marginLeft: -width * 0.14, borderRadius: 999, background: "#000" }} />
      </div>
    </div>
  );
};

export type CardData = {
  from: string;
  initials: string;
  subject: string;
  summary: string;
  chips: string[];
  date: string;
  /** Top and bottom colours of the full-screen card (Evok takes them from the sender). */
  top: string;
  bottom: string;
};

/** Evok's full-screen phone card (D79), in its own look. */
export const Card: React.FC<{ c: CardData; scale?: number }> = ({ c, scale = 1 }) => {
  const u = (n: number) => n * scale;
  return (
    <div style={{ position: "absolute", inset: 0, background: `linear-gradient(180deg, ${c.top} 0%, ${c.bottom} 75%, #120207 100%)`, color: "#fff", fontFamily: FONT }}>
      <div style={{ position: "absolute", top: u(108), left: u(22), right: u(22), height: u(3), borderRadius: 9, background: "rgba(255,255,255,0.85)" }} />
      <div style={{ position: "absolute", top: u(124), left: u(22), right: u(22), display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ background: "#fff", color: c.bottom, fontWeight: 800, fontSize: u(13), padding: `${u(3)}px ${u(9)}px`, borderRadius: 99 }}>NEW</span>
        <span style={{ fontSize: u(15), fontWeight: 600, opacity: 0.9 }}>{c.date}</span>
      </div>
      <div
        style={{
          position: "absolute",
          top: u(170),
          left: "50%",
          marginLeft: u(-70),
          width: u(140),
          height: u(140),
          borderRadius: 999,
          background: "rgba(255,255,255,0.16)",
          boxShadow: "0 0 0 6px rgba(255,255,255,0.06)",
          display: "grid",
          placeItems: "center",
          fontWeight: 900,
          fontSize: u(46),
          letterSpacing: "-0.04em",
        }}
      >
        {c.initials}
      </div>
      <div style={{ position: "absolute", left: u(22), right: u(22), bottom: u(118) }}>
        <div style={{ display: "flex", gap: u(6), flexWrap: "wrap", marginBottom: u(12) }}>
          {c.chips.map((chip, i) => (
            <span
              key={chip}
              style={{
                fontSize: u(12),
                fontWeight: 800,
                padding: `${u(4)}px ${u(10)}px`,
                borderRadius: 99,
                background: i === 0 && chip.includes("HIGH") ? CHERRY : chip.startsWith("DUE") ? "#fff" : "rgba(0,0,0,0.28)",
                color: chip.startsWith("DUE") ? "#0a0a0b" : "#fff",
                border: chip.startsWith("DUE") || chip.includes("HIGH") ? "none" : "1px solid rgba(255,255,255,0.25)",
              }}
            >
              {chip}
            </span>
          ))}
        </div>
        <div style={{ fontSize: u(30), fontWeight: 800, letterSpacing: "-0.03em" }}>{c.from}</div>
        <div style={{ fontSize: u(19), fontWeight: 600, marginTop: u(6), lineHeight: 1.25 }}>{c.subject}</div>
        <div style={{ fontSize: u(15), marginTop: u(10), opacity: 0.82, lineHeight: 1.35 }}>{c.summary}</div>
      </div>
      <TabBar scale={scale} />
    </div>
  );
};

/** The 4-button bottom bar (D85). */
export const TabBar: React.FC<{ scale?: number; active?: number; light?: boolean }> = ({ scale = 1, active = 0, light = false }) => {
  const u = (n: number) => n * scale;
  const tabs = ["Inbox", "To-do", "Search", "New"];
  return (
    <div
      style={{
        position: "absolute",
        left: u(12),
        right: u(12),
        bottom: u(14),
        height: u(68),
        borderRadius: u(34),
        background: light ? "rgba(255,255,255,0.92)" : "rgba(20,20,22,0.82)",
        border: light ? "1px solid rgba(0,0,0,0.06)" : "1px solid rgba(255,255,255,0.1)",
        display: "grid",
        gridTemplateColumns: "repeat(4,1fr)",
        alignItems: "center",
        padding: `0 ${u(6)}px`,
      }}
    >
      {tabs.map((t, i) => (
        <div
          key={t}
          style={{
            height: u(54),
            borderRadius: u(27),
            background: i === active ? (light ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.1)") : "transparent",
            display: "grid",
            placeItems: "center",
            fontSize: u(12),
            fontWeight: i === active ? 700 : 500,
            color: light ? (i === active ? "#0a0a0b" : "#71717a") : i === active ? "#fff" : "#a1a1aa",
            paddingTop: u(22),
            position: "relative",
          }}
        >
          <span style={{ position: "absolute", top: u(9), width: u(18), height: u(18), borderRadius: u(5), border: `${u(2)}px solid currentColor` }} />
          {t}
        </div>
      ))}
    </div>
  );
};

/** Ease helper: 0..1 between two frames. */
export function useProgress(from: number, to: number, easing = ease) {
  const frame = useCurrentFrame();
  return interpolate(frame, [from, to], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
}
