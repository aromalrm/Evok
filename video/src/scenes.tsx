import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig, spring } from "remotion";
import { Alien, CHERRY, Wordmark, WORDMARK_RECTS } from "./brand";
import { Card, ease, Phone, Stage, useOut, useProgress, useSpring, Words, FONT, TabBar, type CardData } from "./ui";

const center: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" };

// 1. Hook: an unread counter that races up. ------------------------------------------------
export const Hook: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const count = Math.round(interpolate(frame, [4, 46], [0, 2847], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: (t) => 1 - Math.pow(1 - t, 3) }));
  const pop = useSpring(2, { damping: 12 });
  const shake = frame > 46 && frame < 56 ? Math.sin(frame * 3) * (56 - frame) * 0.8 : 0;
  const out = useOut(duration);
  return (
    <Stage glow={interpolate(frame, [0, 50], [0.3, 1.2], { extrapolateRight: "clamp" })}>
      <AbsoluteFill style={{ ...center, opacity: out }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 28, transform: `scale(${0.8 + pop * 0.2}) translateX(${shake}px)` }}>
          <span style={{ fontSize: 230, fontWeight: 900, letterSpacing: "-0.06em", fontVariantNumeric: "tabular-nums", color: "#fff" }}>{count.toLocaleString("en-US")}</span>
          <span style={{ fontSize: 86, fontWeight: 800, letterSpacing: "-0.04em", color: CHERRY }}>unread</span>
        </div>
        <div style={{ marginTop: 18 }}>
          <Words text="Sound familiar?" delay={52} size={64} weight={600} color="rgba(255,255,255,0.7)" />
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 2. The wordmark builds itself, pixel row by pixel row. ---------------------------------
export const Logo: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const px = 34;
  const out = useOut(duration);
  return (
    <Stage glow={1.3}>
      <AbsoluteFill style={{ ...center, opacity: out }}>
        <svg viewBox="0 0 27 8" width={27 * px} height={8 * px} shapeRendering="crispEdges" style={{ overflow: "visible", filter: "drop-shadow(0 0 40px rgba(210,4,45,0.55))" }}>
          {WORDMARK_RECTS.map((r, i) => {
            const s = spring({ frame: frame - 2 - (r.x + r.y * 2) * 0.55, fps, config: { damping: 14, stiffness: 170, mass: 0.6 } });
            const dx = (r.x - 13) * (1 - s) * 1.6;
            const dy = (r.y - 4 - 10) * (1 - s);
            return <rect key={i} x={r.x + dx} y={r.y + dy} width={r.w} height={1} fill={CHERRY} opacity={s} />;
          })}
        </svg>
        <div style={{ marginTop: 64 }}>
          <Words text="Your inbox, triaged by AI." delay={30} size={72} weight={700} highlight={["AI"]} />
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 3. Swipe: a tilted phone with Evok's full-screen cards. -----------------------------------
const CARDS: CardData[] = [
  {
    from: "Priya Natarajan",
    initials: "PN",
    subject: "Contract redlines — need your yes by Thu",
    summary: "Legal flagged clause 4.2. Priya needs your approval before Thursday's signing.",
    chips: ["HIGH PRIORITY", "ACTION", "DUE THU"],
    date: "Dec 28",
    top: "#e0103a",
    bottom: "#7a0019",
  },
  {
    from: "Flight desk",
    initials: "FD",
    subject: "Gate change: now departing B14",
    summary: "Your Thursday flight now leaves at 7:45 PM from gate B14. Seat 2A.",
    chips: ["NORMAL", "FYI"],
    date: "Dec 27",
    top: "#1f6feb",
    bottom: "#0b2d66",
  },
  {
    from: "Weekly Digest",
    initials: "WD",
    subject: "12 things we shipped this week",
    summary: "Product newsletter. Low priority: one tap clears all of these.",
    chips: ["LOW PRIORITY", "PROMO"],
    date: "Dec 26",
    top: "#6d28d9",
    bottom: "#2b0f5c",
  },
];

export const Swipe: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const enter = useSpring(0, { damping: 20, stiffness: 90 });
  // Card 1 goes right (Done) at ~35, card 2 goes left (To-do) at ~95.
  const s1 = useProgress(34, 54);
  const s2 = useProgress(94, 114);
  const tiltY = interpolate(frame, [0, duration], [-16, -6]);
  const out = useOut(duration);
  const stamp = (p: number, start: number) => interpolate(frame, [start - 14, start - 4, start + 2], [0, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) * (p < 1 ? 1 : 0);
  const caption = frame < 76 ? 0 : 1;
  return (
    <Stage glow={0.9}>
      <AbsoluteFill style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 130, opacity: out }}>
        <div style={{ width: 700, position: "relative", height: 300 }}>
          <div style={{ position: "absolute", inset: 0, opacity: 1 - caption, transform: `translateY(${caption * -30}px)` }}>
            <Words text="Swipe right." delay={6} size={104} style={{ justifyContent: "flex-start" }} />
            <Words text="Done." delay={16} size={104} color={CHERRY} style={{ justifyContent: "flex-start" }} />
          </div>
          <div style={{ position: "absolute", inset: 0, opacity: caption }}>
            <Words text="Swipe left." delay={78} size={104} style={{ justifyContent: "flex-start" }} />
            <Words text="Saved to To-do." delay={88} size={104} color={CHERRY} style={{ justifyContent: "flex-start" }} />
          </div>
        </div>
        <div style={{ perspective: 1800 }}>
          <div style={{ transform: `translateY(${(1 - enter) * 500}px) rotateY(${tiltY}deg) rotateX(6deg) rotateZ(${(1 - enter) * 8}deg)` }}>
            <Phone width={420}>
              {[2, 1, 0].map((i) => {
                const p = i === 0 ? s1 : i === 1 ? s2 : 0;
                const dir = i === 0 ? 1 : -1;
                const behind = i === 1 ? 1 - s1 : i === 2 ? 1 - s2 : 0;
                return (
                  <div
                    key={i}
                    style={{
                      position: "absolute",
                      inset: 0,
                      transform: `translateX(${p * dir * 560}px) rotate(${p * dir * 14}deg) scale(${1 - behind * 0.04})`,
                      transformOrigin: "50% 120%",
                    }}
                  >
                    <Card c={CARDS[i]} scale={420 / 430 / 1.0} />
                  </div>
                );
              })}
              {/* Swipe labels: a green Done on the right swipe, a To-do on the left one. */}
              <Stamp text="DONE ✓" color="#16a34a" opacity={stamp(s1, 54)} side="left" />
              <Stamp text="TO-DO" color="#f59e0b" opacity={stamp(s2, 114)} side="right" />
              <div style={{ position: "absolute", top: 58, left: 22, right: 22, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ width: 40, height: 40, borderRadius: 99, background: "rgba(0,0,0,0.25)", display: "grid", placeItems: "center" }}>
                  <div style={{ width: 16, height: 2, background: "#fff", boxShadow: "0 -5px 0 #fff, 0 5px 0 #fff" }} />
                </div>
                <Wordmark height={22} />
                <div style={{ width: 40, height: 40, borderRadius: 99, background: CHERRY, display: "grid", placeItems: "center", fontWeight: 800, fontSize: 17 }}>A</div>
              </div>
            </Phone>
          </div>
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

const Stamp: React.FC<{ text: string; color: string; opacity: number; side: "left" | "right" }> = ({ text, color, opacity, side }) => (
  <div
    style={{
      position: "absolute",
      top: 230,
      [side]: 26,
      opacity,
      transform: `rotate(${side === "left" ? -14 : 14}deg) scale(${0.8 + opacity * 0.2})`,
      border: `4px solid ${color}`,
      color,
      borderRadius: 14,
      padding: "6px 16px",
      fontSize: 34,
      fontWeight: 900,
      letterSpacing: "0.04em",
      background: "rgba(0,0,0,0.25)",
    }}
  >
    {text}
  </div>
);

// 4. Ranking: rows get scores and sort themselves. ---------------------------------------------
const ROWS = [
  { from: "Weekly Digest", subject: "12 things we shipped", score: 14, cat: "Promo" },
  { from: "Priya Natarajan", subject: "Contract redlines — need your yes", score: 93, cat: "Action" },
  { from: "LinkedIn", subject: "You appeared in 14 searches", score: 22, cat: "FYI" },
  { from: "Maya Chen", subject: "Can we move Thursday's review?", score: 81, cat: "Reply" },
  { from: "Flight desk", subject: "Gate change: now departing B14", score: 58, cat: "FYI" },
];

export const Ranking: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scored = useProgress(22, 52);
  const sortAt = 58;
  const order = [...ROWS].map((r, i) => ({ ...r, i })).sort((a, b) => b.score - a.score);
  const out = useOut(duration);
  const rowH = 104;
  return (
    <Stage glow={0.8}>
      <AbsoluteFill style={{ ...center, opacity: out }}>
        <Words text="Every email, ranked." delay={0} size={92} highlight={["ranked"]} />
        <div style={{ position: "relative", width: 1080, height: rowH * ROWS.length, marginTop: 56 }}>
          {ROWS.map((r, i) => {
            const target = order.findIndex((o) => o.i === i);
            const move = spring({ frame: frame - sortAt - target * 2, fps, config: { damping: 17, stiffness: 120 } });
            const y = interpolate(move, [0, 1], [i * rowH, target * rowH]);
            const enter = spring({ frame: frame - 6 - i * 3, fps, config: { damping: 16 } });
            const score = Math.round(r.score * scored);
            const tone = r.score >= 70 ? CHERRY : r.score >= 40 ? "#e4e4e7" : "#52525b";
            const label = r.score >= 70 ? "High" : r.score >= 40 ? "Normal" : "Low";
            const top = target < 2 && move > 0.6;
            return (
              <div
                key={r.from}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  top: y,
                  height: rowH - 16,
                  opacity: enter,
                  transform: `translateX(${(1 - enter) * 80}px) scale(${top ? 1.02 : 1})`,
                  borderRadius: 26,
                  background: top ? "rgba(210,4,45,0.14)" : "rgba(255,255,255,0.05)",
                  border: `1.5px solid ${top ? "rgba(210,4,45,0.55)" : "rgba(255,255,255,0.08)"}`,
                  display: "flex",
                  alignItems: "center",
                  padding: "0 30px",
                  gap: 24,
                }}
              >
                <div style={{ width: 54, height: 54, borderRadius: 99, background: "rgba(255,255,255,0.1)", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 22 }}>{r.from[0]}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em" }}>{r.from}</div>
                  <div style={{ fontSize: 21, color: "#a1a1aa", marginTop: 2 }}>{r.subject}</div>
                </div>
                <span style={{ fontSize: 18, fontWeight: 700, padding: "6px 14px", borderRadius: 10, background: "rgba(255,255,255,0.08)", color: "#d4d4d8" }}>{r.cat}</span>
                <div style={{ width: 170, display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ flex: 1, height: 8, borderRadius: 9, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                    <div style={{ width: `${score}%`, height: "100%", background: tone, borderRadius: 9 }} />
                  </div>
                  <span style={{ fontSize: 26, fontWeight: 800, width: 44, textAlign: "right", fontVariantNumeric: "tabular-nums", color: tone }}>{score}</span>
                </div>
                <span style={{ width: 92, fontSize: 18, fontWeight: 800, color: tone, opacity: scored }}>{label}</span>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 5. Voice: the alien listens, words appear, a draft is written. -------------------------------
const SPOKEN = "Tell Priya I'll sign Thursday morning.";
const DRAFT = ["Hi Priya,", "Thanks for the redlines — all good on my side. I'll sign Thursday morning.", "Best, Alex"];

export const Voice: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const listening = frame < 62;
  const level = listening ? 0.35 + 0.65 * Math.abs(Math.sin(frame / 2.3) * Math.cos(frame / 5.1)) : 0;
  const typed = SPOKEN.slice(0, Math.floor(interpolate(frame, [8, 58], [0, SPOKEN.length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })));
  const draftIn = useSpring(66, { damping: 16 });
  const draftChars = Math.floor(interpolate(frame, [72, 118], [0, DRAFT.join(" ").length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const bob = listening ? Math.sin(frame / 3) * 8 * level : Math.sin(frame / 10) * 4;
  const blink = frame % 70 > 66 ? 1 : 0;
  const out = useOut(duration);
  let left = draftChars;
  return (
    <Stage glow={1.1}>
      <AbsoluteFill style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 110, opacity: out }}>
        <div style={{ ...center, width: 560 }}>
          <div style={{ position: "relative", transform: `translateY(${bob}px)` }}>
            <div
              style={{
                position: "absolute",
                inset: -70,
                borderRadius: 999,
                background: `radial-gradient(circle, rgba(210,4,45,${0.25 + level * 0.4}) 0%, rgba(210,4,45,0) 70%)`,
                transform: `scale(${1 + level * 0.25})`,
              }}
            />
            <div style={{ width: 300, height: 300, borderRadius: 999, background: "#141416", border: "1.5px solid rgba(255,255,255,0.1)", display: "grid", placeItems: "center" }}>
              <Alien size={190} mouth={level} blink={blink} antenna={Math.sin(frame / (listening ? 2 : 6)) * 10} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 7, height: 70, alignItems: "center", marginTop: 46 }}>
            {Array.from({ length: 22 }, (_, i) => {
              const h = listening ? 10 + 56 * Math.abs(Math.sin(frame / 2.2 + i * 0.9) * Math.sin(frame / 7 + i * 0.4)) : 8;
              return <div key={i} style={{ width: 8, height: h, borderRadius: 9, background: i % 3 === 0 ? CHERRY : "rgba(255,255,255,0.55)" }} />;
            })}
          </div>
          <div style={{ marginTop: 28, width: 620, fontSize: 34, fontWeight: 600, minHeight: 90, color: "rgba(255,255,255,0.85)", textAlign: "center" }}>
            {`“${typed}”`}
          </div>
        </div>
        <div style={{ width: 700 }}>
          <div style={{ opacity: 1 - draftIn, position: "absolute" }}>
            <Words text="Just say it." delay={4} size={100} style={{ justifyContent: "flex-start" }} />
          </div>
          <div style={{ opacity: draftIn, transform: `translateY(${(1 - draftIn) * 40}px)` }}>
            <Words text="Evok writes it." delay={64} size={80} color={CHERRY} style={{ justifyContent: "flex-start", marginBottom: 30 }} />
            <div style={{ borderRadius: 30, background: "#fff", color: "#0a0a0b", padding: "34px 38px", boxShadow: "0 40px 90px -30px rgba(210,4,45,0.6)" }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: "#71717a", marginBottom: 14 }}>Reply to Priya Natarajan</div>
              {DRAFT.map((line, i) => {
                const shown = line.slice(0, Math.max(0, left));
                left -= line.length + 1;
                return (
                  <div key={i} style={{ fontSize: 27, lineHeight: 1.4, minHeight: 38, marginBottom: i === 1 ? 14 : 4, fontWeight: 500 }}>
                    {shown}
                  </div>
                );
              })}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
                <span style={{ background: CHERRY, color: "#fff", fontWeight: 800, fontSize: 22, padding: "14px 30px", borderRadius: 99, opacity: interpolate(frame, [118, 126], [0.35, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>Send</span>
              </div>
            </div>
          </div>
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 6. Tasks found in the mail, ticked one by one. -----------------------------------------------
const TASKS = [
  { title: "Sign the Northstar contract", meta: "Due Thu · Priya Natarajan", hot: true },
  { title: "Pay the December invoice", meta: "Due tomorrow · Sam Ortiz", hot: true },
  { title: "Reply to Maya about Thursday's review", meta: "Maya Chen", hot: false },
  { title: "Book the flight for the offsite", meta: "Due Jan 8 · Travel desk", hot: false },
];

export const Tasks: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const out = useOut(duration);
  return (
    <Stage glow={0.8}>
      <AbsoluteFill style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 120, opacity: out }}>
        <div style={{ width: 640 }}>
          <Words text="Tasks," delay={0} size={100} style={{ justifyContent: "flex-start" }} />
          <Words text="found in your mail." delay={8} size={100} color={CHERRY} style={{ justifyContent: "flex-start" }} />
        </div>
        <div style={{ width: 760, borderRadius: 34, background: "rgba(255,255,255,0.05)", border: "1.5px solid rgba(255,255,255,0.09)", padding: "18px 10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 26px 16px", fontSize: 22, fontWeight: 700, color: "#d4d4d8" }}>
            <span style={{ color: CHERRY, fontSize: 24 }}>✦</span> Tasks from your email
          </div>
          {TASKS.map((t, i) => {
            const enter = spring({ frame: frame - 12 - i * 6, fps, config: { damping: 15 } });
            const tickAt = 52 + i * 14;
            const tick = i < 2 ? spring({ frame: frame - tickAt, fps, config: { damping: 11, stiffness: 200 } }) : 0;
            return (
              <div
                key={t.title}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 24,
                  padding: "22px 26px",
                  borderTop: i ? "1px solid rgba(255,255,255,0.07)" : "none",
                  opacity: enter * (1 - tick * 0.45),
                  transform: `translateY(${(1 - enter) * 40}px)`,
                }}
              >
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 99,
                    border: `3px solid ${tick > 0.1 ? CHERRY : t.hot ? "rgba(210,4,45,0.8)" : "rgba(255,255,255,0.35)"}`,
                    background: tick > 0.1 ? CHERRY : "transparent",
                    display: "grid",
                    placeItems: "center",
                    transform: `scale(${1 + Math.sin(tick * Math.PI) * 0.25})`,
                  }}
                >
                  <svg viewBox="0 0 24 24" width={22} height={22} style={{ opacity: tick }}>
                    <path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={24} strokeDashoffset={24 * (1 - tick)} />
                  </svg>
                </div>
                <div>
                  <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: "-0.015em", textDecoration: tick > 0.5 ? "line-through" : "none" }}>{t.title}</div>
                  <div style={{ fontSize: 20, color: t.hot && tick < 0.5 ? "#ff4d6d" : "#a1a1aa", marginTop: 4, fontWeight: 500 }}>{t.meta}</div>
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 7. Search: ask the inbox, get the answer. ------------------------------------------------------
const QUESTION = "When does my flight leave?";

export const Search: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const typed = QUESTION.slice(0, Math.floor(interpolate(frame, [14, 46], [0, QUESTION.length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })));
  const answer = useSpring(56, { damping: 15 });
  const bar = useSpring(4, { damping: 18 });
  const out = useOut(duration);
  return (
    <Stage glow={1}>
      <AbsoluteFill style={{ ...center, opacity: out }}>
        <div style={{ fontSize: 20, fontWeight: 700, padding: "8px 18px", borderRadius: 99, border: "1px solid rgba(255,255,255,0.15)", color: "#d4d4d8", marginBottom: 26, opacity: bar }}>
          Answers from your mail only
        </div>
        <Words text="Ask your inbox anything." delay={0} size={92} highlight={["inbox"]} />
        <div
          style={{
            marginTop: 50,
            width: 1100,
            height: 104,
            borderRadius: 999,
            background: "rgba(255,255,255,0.07)",
            border: "1.5px solid rgba(255,255,255,0.14)",
            backdropFilter: "blur(10px)",
            display: "flex",
            alignItems: "center",
            padding: "0 16px 0 40px",
            gap: 22,
            transform: `scale(${0.9 + bar * 0.1})`,
            opacity: bar,
          }}
        >
          <svg viewBox="0 0 24 24" width={34} height={34} fill="none" stroke="#a1a1aa" strokeWidth={2.2} strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span style={{ flex: 1, fontSize: 36, fontWeight: 500 }}>
            {typed}
            <span style={{ opacity: frame % 16 < 8 && frame < 56 ? 1 : 0, color: CHERRY }}>|</span>
          </span>
          <span style={{ background: CHERRY, borderRadius: 99, padding: "20px 38px", fontSize: 26, fontWeight: 800 }}>Ask</span>
        </div>
        <div
          style={{
            marginTop: 28,
            width: 1100,
            borderRadius: 32,
            background: "#fff",
            color: "#0a0a0b",
            padding: "34px 42px",
            opacity: answer,
            transform: `translateY(${(1 - answer) * 50}px)`,
            boxShadow: "0 40px 90px -30px rgba(210,4,45,0.55)",
          }}
        >
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: "-0.03em" }}>
            Thursday at <span style={{ color: CHERRY }}>7:45 PM</span>, from gate B14.
          </div>
          <div style={{ fontSize: 22, color: "#52525b", marginTop: 10 }}>The gate moved — you&apos;re in seat 2A.</div>
          <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
            <span style={{ fontSize: 18, fontWeight: 700, padding: "7px 14px", borderRadius: 10, background: "#f4f4f5", color: "#3f3f46" }}>[1] Flight desk · Gate change · Dec 27</span>
          </div>
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

// 8. Montage: quick feature flashes. -------------------------------------------------------------
const FLASHES = [
  { a: "Clean up", b: "newsletters in one tap." },
  { a: "Alerts", b: "only for mail that matters." },
  { a: "On your phone.", b: "Installs like an app." },
];

export const Montage: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const per = duration / FLASHES.length;
  const i = Math.min(FLASHES.length - 1, Math.floor(frame / per));
  const local = frame - i * per;
  const f = FLASHES[i];
  const zoom = interpolate(local, [0, per], [1.08, 1]);
  return (
    <Stage glow={1.2}>
      <AbsoluteFill style={{ ...center, transform: `scale(${zoom})` }}>
        <div key={i}>
          <Words text={f.a} delay={i * per} size={150} color={CHERRY} />
          <Words text={f.b} delay={i * per + 4} size={78} weight={700} style={{ marginTop: 14 }} />
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", bottom: 70, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 12 }}>
        {FLASHES.map((_, k) => (
          <div key={k} style={{ width: k === i ? 46 : 12, height: 12, borderRadius: 9, background: k === i ? CHERRY : "rgba(255,255,255,0.25)" }} />
        ))}
      </div>
    </Stage>
  );
};

// 9. End card. --------------------------------------------------------------------------------
export const End: React.FC<{ duration: number }> = () => {
  const frame = useCurrentFrame();
  const logo = useSpring(0, { damping: 14, stiffness: 110 });
  const alien = useSpring(26, { damping: 9, stiffness: 160 });
  const url = useProgress(40, 60);
  return (
    <Stage glow={1.4}>
      <AbsoluteFill style={center}>
        <div style={{ transform: `scale(${0.7 + logo * 0.3})`, opacity: logo, filter: "drop-shadow(0 0 50px rgba(210,4,45,0.6))", display: "flex", alignItems: "flex-end", gap: 34 }}>
          <Wordmark height={210} />
          <div style={{ transform: `translateY(${(1 - alien) * 120}px) rotate(${(1 - alien) * -30}deg)`, opacity: alien, marginBottom: 6 }}>
            <Alien size={150} blink={frame % 60 > 56 ? 1 : 0} antenna={Math.sin(frame / 6) * 8} />
          </div>
        </div>
        <div style={{ marginTop: 60 }}>
          <Words text="Inbox zero at the speed of a swipe." delay={18} size={70} weight={700} />
        </div>
        <div
          style={{
            marginTop: 50,
            display: "flex",
            alignItems: "center",
            gap: 18,
            opacity: url,
            transform: `translateY(${(1 - url) * 20}px)`,
            fontFamily: FONT,
          }}
        >
          <span style={{ background: CHERRY, color: "#fff", fontWeight: 800, fontSize: 30, padding: "18px 40px", borderRadius: 99, boxShadow: "0 16px 40px -12px rgba(210,4,45,0.8)" }}>Try Evok</span>
          <span style={{ fontSize: 30, fontWeight: 600, color: "rgba(255,255,255,0.75)" }}>evok-web.vercel.app · for Gmail</span>
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

export { ease, TabBar };
