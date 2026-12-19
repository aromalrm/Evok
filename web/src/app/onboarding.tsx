"use client";

import { useEffect, useRef, useState } from "react";
import { api, limitMessage } from "@/lib/api";
import { ThemeToggle } from "./theme-switch";

/** Set once the user has finished (or skipped) the swipe tutorial on this device. */
export const ONBOARDED_KEY = "evok:onboarded";

export function hasOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    return true;
  }
}

// --- brand ------------------------------------------------------------------------

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-baseline gap-0.5 font-display text-[1.65rem] leading-none tracking-tight ${className}`}>
      evok
      <span aria-hidden className="inline-block h-[0.32em] w-[0.32em] rounded-full bg-cherry ring-1 ring-ink/10" />
    </span>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="h-[18px] w-[18px]">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

// --- welcome ----------------------------------------------------------------------

const DEMO_CARDS = [
  { from: "Priya Natarajan", subject: "Contract redlines — need your yes by Thu", tag: "Action", due: "Due Thu", tone: "cherry", summary: "Legal flagged clause 4.2. Priya needs your approval before Thursday’s signing." },
  { from: "Flight desk", subject: "Gate change: now departing B14", tag: "FYI", due: null, tone: "plain", summary: "Your Thursday flight now leaves at 7:45 PM from B14. Seat 2A." },
  { from: "Weekly Digest", subject: "12 things we shipped this week", tag: "Promo", due: null, tone: "plain", summary: "Product newsletter. Low priority: one tap clears all of these." },
] as const;

export function Welcome({ error, reauth, notice, footer }: { error?: string; reauth?: boolean; notice?: string; footer?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 pt-6">
        <Wordmark />
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <a href="/api/auth/google/start" className="text-sm font-medium text-zinc-600 underline-offset-4 hover:text-ink hover:underline dark:text-zinc-400 dark:hover:text-zinc-100">
            Sign in
          </a>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-14 px-6 py-12 lg:grid-cols-[1.05fr_1fr] lg:py-0">
        <section className="animate-rise">
          <p className="eyebrow mb-6">AI triage for Gmail</p>
          <h1 className="font-display text-[3.4rem] leading-[0.95] tracking-tight sm:text-7xl">
            {reauth ? (
              <>
                Welcome <em className="not-italic text-cherry">back.</em>
              </>
            ) : (
              <>
                Email, sorted
                <br />
                <em className="not-italic text-cherry">before you open it.</em>
              </>
            )}
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">
            {reauth
              ? "Your Google sign-in expired. Reconnect to keep your inbox in sync. Nothing you did was lost."
              : "Evok reads your inbox, ranks what matters, and hands it to you one card at a time. Swipe right when it's done, left for later."}
          </p>

          {notice && <Banner tone="ok">{notice}</Banner>}
          {error && <Banner tone="error">{error}</Banner>}

          <div className="mt-9 flex flex-wrap items-center gap-4">
            <a href="/api/auth/google/start" className="btn-cherry px-7 py-4 text-base">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
                <GoogleMark />
              </span>
              {reauth ? "Reconnect Gmail" : "Continue with Google"}
            </a>
            <span className="text-sm text-zinc-500">Free while in beta</span>
          </div>

          <ul className="mt-12 grid max-w-lg gap-4 border-t border-zinc-200 pt-6 text-sm sm:grid-cols-3 dark:border-zinc-800">
            {[
              ["Ranked", "An AI score on every thread, learned from what you open and skip."],
              ["Private", "Bodies encrypted at rest. Nothing sends without your tap."],
              ["Reversible", "Every swipe has undo. Gmail stays the source of truth."],
            ].map(([t, d]) => (
              <li key={t}>
                <p className="font-medium">{t}</p>
                <p className="mt-1 leading-snug text-zinc-500">{d}</p>
              </li>
            ))}
          </ul>
        </section>

        <DemoStack />
      </main>

      {!reauth && <LandingDetails />}
      {footer}
    </div>
  );
}

/** Below the fold on the public homepage: how Evok works and what it does with your Gmail (M12). */
function LandingDetails() {
  return (
    <>
      <section aria-labelledby="how" className="mx-auto w-full max-w-6xl px-6 pb-16 pt-20">
        <p className="eyebrow">How it works</p>
        <h2 id="how" className="mt-3 font-display text-4xl leading-none tracking-tight sm:text-5xl">
          Three moves. <span className="text-cherry">Inbox handled.</span>
        </h2>
        <ol className="mt-10 grid gap-4 sm:grid-cols-3">
          {[
            ["1", "Connect Gmail", "Sign in with Google. Evok imports your last 30 days and ranks every thread by what needs you."],
            ["2", "Swipe through", "One card at a time, most important first. Right is done, left is later. Low-priority mail waits at the end, with one-tap unsubscribe."],
            ["3", "Reply by voice", "Hold to talk, say your points, and Evok drafts the reply in your tone. Nothing sends until you tap Send."],
          ].map(([n, t, d]) => (
            <li key={n} className="surface p-6">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-cherry font-display text-sm text-white">{n}</span>
              <p className="mt-4 text-lg font-bold">{t}</p>
              <p className="mt-1.5 leading-relaxed text-zinc-600 dark:text-zinc-400">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="data" className="bg-ink text-paper dark:bg-zinc-950">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <p className="eyebrow text-zinc-400">Your data</p>
            <h2 id="data" className="mt-3 font-display text-4xl leading-none tracking-tight sm:text-5xl">
              Your mail is <span className="text-cherry">yours.</span>
            </h2>
            <p className="mt-5 max-w-md leading-relaxed text-zinc-400">
              Evok asks Google for permission to read, send and organise your Gmail, and uses it only to run the features you see here.
            </p>
            <a href="/privacy" className="mt-6 inline-block font-bold text-white underline decoration-cherry decoration-2 underline-offset-4">
              Read the privacy policy
            </a>
          </div>
          <ul className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Never sold, never ads", "No advertising, no data brokers, no selling your information."],
              ["Never trains AI", "Your email is not used to train AI models, ours or anyone else's."],
              ["Encrypted at rest", "Email bodies, summaries, drafts and your Google token are encrypted."],
              ["You stay in control", "Every action has undo. Nothing sends without your tap. Evok never deletes mail."],
              ["Delete in one step", "Delete your account in Settings to erase your data and revoke Google access."],
              ["Gmail stays the source", "Done archives, Later snoozes. Everything is still in Gmail."],
            ].map(([t, d]) => (
              <li key={t} className="rounded-3xl border border-white/10 bg-white/5 p-5">
                <p className="font-bold text-white">{t}</p>
                <p className="mt-1 leading-relaxed text-zinc-400">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

function Banner({ tone, children }: { tone: "ok" | "error"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`mt-6 max-w-md rounded-2xl px-4 py-3 text-sm ${
        tone === "ok" ? "bg-cherry/40 text-cherry-deep dark:bg-cherry/15 dark:text-cherry" : "bg-cherry/10 text-cherry-deep dark:text-cherry"
      }`}
    >
      {children}
    </p>
  );
}

/** A looping, decorative card stack that shows the two gestures. */
function DemoStack() {
  return (
    <div aria-hidden className="relative mx-auto hidden aspect-[4/5] w-full max-w-md select-none sm:block">
      <div className="absolute inset-0 rounded-[2.5rem] bg-[radial-gradient(90%_70%_at_75%_15%,var(--color-cherry)_0%,transparent_60%)] opacity-30 blur-3xl dark:opacity-40" />
      <div className="absolute inset-x-8 top-[14%] flex justify-between text-xs font-extrabold uppercase tracking-wide">
        <span className="rounded-full border-2 border-ink bg-white px-3 py-1 text-ink">← Later</span>
        <span className="rounded-full bg-cherry px-2.5 py-1 text-white">Done →</span>
      </div>
      <div className="absolute inset-x-8 top-[24%] h-[56%]">
        {[2, 1].map((d) => (
          <div
            key={d}
            className={`${DARK_CARD} absolute inset-0 overflow-hidden`}
            style={{ transform: `translateY(${d * 14}px) scale(${1 - d * 0.05})`, ...darkBg(false) }}
          >
            <div className="flex h-full flex-col p-7" style={{ opacity: d === 1 ? 0.55 : 0 }}>
              <DemoCardBody card={DEMO_CARDS[d]} />
            </div>
          </div>
        ))}
        <div className={`${DARK_CARD} absolute inset-0 flex animate-demo-swipe flex-col p-7`} style={darkBg(true)}>
          <DemoCardBody card={DEMO_CARDS[0]} />
        </div>
      </div>
      <p className="absolute inset-x-0 bottom-[6%] text-center text-xs font-bold uppercase tracking-wide text-zinc-500">
        Highest priority first
      </p>
    </div>
  );
}

function DemoCardBody({ card }: { card: (typeof DEMO_CARDS)[number] }) {
  return (
    <>
      <div className="flex items-center justify-between text-sm text-white/70">
        <span className="flex items-center gap-2">
          {card.tone === "cherry" && <span className="h-2 w-2 rounded-full bg-cherry ring-2 ring-white/20" />}
          9:41 AM
        </span>
        <span className="flex gap-1">
          <span className="h-1 w-5 rounded-full bg-white" />
          <span className="h-1 w-5 rounded-full bg-white/30" />
        </span>
      </div>
      <div className="mt-auto">
        <p className="font-display text-[1.9rem] leading-none">{card.from}</p>
        <p className="mt-2 text-lg font-bold leading-snug">{card.subject}</p>
        <div className="mt-3 flex gap-1.5">
          {card.tone === "cherry" && <span className="rounded-full border border-cherry bg-cherry px-3 py-1 text-xs font-bold text-white">High priority</span>}
          <span className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs font-bold">{card.tag}</span>
          {card.due && <span className="rounded-full border border-white bg-white px-3 py-1 text-xs font-bold text-ink">{card.due}</span>}
        </div>
        <p className="mt-3 text-[15px] leading-snug text-white/75">{card.summary}</p>
      </div>
    </>
  );
}

const DARK_CARD = "rounded-[1.75rem] bg-ink text-white shadow-card ring-1 ring-black/5 dark:ring-white/10";
const darkBg = (hot: boolean) => ({
  backgroundImage: `${hot ? "radial-gradient(130% 70% at 100% 0%, rgb(210 4 45 / 0.6), transparent 60%), " : ""}linear-gradient(180deg, #2a2a2e 0%, #0a0a0b 72%)`,
});

// --- importing --------------------------------------------------------------------

export function Importing({ count, name }: { count: number; name?: string | null }) {
  const steps = [
    { label: "Gmail connected", done: true },
    { label: count > 0 ? `Reading the last 30 days · ${count.toLocaleString()} conversations` : "Reading the last 30 days", done: false },
    { label: "Ranking by what needs you", done: false },
  ];
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-6xl px-6 pt-6">
        <Wordmark />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
        <p className="eyebrow animate-rise">Setting up</p>
        <h1 className="mt-4 animate-rise font-display text-5xl leading-[1] tracking-tight">
          {name ? `Hi ${name.split(" ")[0]}.` : "Hi."}
          <br />
          <em className="not-italic text-cherry">Reading your inbox.</em>
        </h1>
        <div className="mt-8 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div className="h-full w-full animate-shimmer rounded-full bg-[linear-gradient(90deg,transparent,var(--color-cherry),transparent)] bg-[length:50%_100%] bg-no-repeat" />
        </div>
        <ol className="mt-8 space-y-4">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-3 text-[15px]" style={{ animationDelay: `${i * 90}ms` }}>
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${
                  s.done ? "bg-cherry text-white" : i === 1 ? "border-2 border-ink border-t-transparent animate-spin dark:border-zinc-100 dark:border-t-transparent" : "border border-zinc-300 dark:border-zinc-700"
                }`}
              >
                {s.done ? "✓" : ""}
              </span>
              <span className={s.done || i === 1 ? "" : "text-zinc-500"}>{s.label}</span>
            </li>
          ))}
        </ol>
        <p className="mt-10 text-sm leading-relaxed text-zinc-500">
          This takes under a minute for most inboxes. You can close the tab: it picks up where it left off.
        </p>
      </main>
    </div>
  );
}

// --- tutorial ---------------------------------------------------------------------

type Step = "done" | "later" | "tone";

/** First-run walkthrough: practise both swipes on sample cards, then set an optional drafting tone. */
export function Tutorial({ initialTone, onFinish }: { initialTone: string | null; onFinish: (tone: string | null) => void }) {
  const [step, setStep] = useState<Step>("done");
  const [tone, setTone] = useState(initialTone ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async (save: boolean) => {
    let saved = initialTone;
    if (save && tone.trim() !== (initialTone ?? "")) {
      setSaving(true);
      setError(null);
      try {
        const res = await api<{ tonePreference: string | null }>("/api/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tonePreference: tone.trim() || null }),
        });
        saved = res.tonePreference;
      } catch (err) {
        setSaving(false);
        setError(limitMessage(err) ?? "Couldn't save that. You can set it later in Settings.");
        return;
      }
    }
    try {
      localStorage.setItem(ONBOARDED_KEY, "1");
    } catch {
      /* private mode: show the tutorial again next time */
    }
    onFinish(saved);
  };

  const index = step === "done" ? 0 : step === "later" ? 1 : 2;

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 pt-6">
        <Wordmark />
        <button onClick={() => void finish(false)} className="text-sm text-zinc-500 hover:text-ink dark:hover:text-zinc-100">
          Skip
        </button>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 py-10">
        <div className="flex gap-1.5" aria-label={`Step ${index + 1} of 3`}>
          {[0, 1, 2].map((i) => (
            <span key={i} className={`h-1 flex-1 rounded-full transition-colors ${i <= index ? "bg-ink dark:bg-zinc-100" : "bg-zinc-200 dark:bg-zinc-800"}`} />
          ))}
        </div>

        {step !== "tone" ? (
          <div key={step} className="flex flex-1 animate-rise flex-col">
            <p className="eyebrow mt-10">{step === "done" ? "Gesture 1 of 2" : "Gesture 2 of 2"}</p>
            <h1 className="mt-3 font-display text-5xl leading-[1] tracking-tight">
              {step === "done" ? (
                <>
                  Swipe right
                  <br />
                  <em className="not-italic text-cherry">when it&apos;s done.</em>
                </>
              ) : (
                <>
                  Swipe left
                  <br />
                  <em className="not-italic text-cherry">to see it later.</em>
                </>
              )}
            </h1>
            <p className="mt-4 text-zinc-600 dark:text-zinc-400">
              {step === "done"
                ? "Done archives the thread in Gmail. Changed your mind? Undo for a few seconds after."
                : "Later snoozes it. It comes back to the top of your stack at the time you pick."}
            </p>
            <PracticeCard
              direction={step === "done" ? "right" : "left"}
              onComplete={() => setStep(step === "done" ? "later" : "tone")}
            />
            <p className="mt-6 hidden items-center justify-center gap-2 text-sm text-zinc-500 sm:flex">
              or press <span className="kbd">{step === "done" ? "→" : "←"}</span>
            </p>
          </div>
        ) : (
          <div className="flex flex-1 animate-rise flex-col">
            <p className="eyebrow mt-10">Optional</p>
            <h1 className="mt-3 font-display text-5xl leading-[1] tracking-tight">
              How do you
              <br />
              <em className="not-italic text-cherry">sound?</em>
            </h1>
            <p className="mt-4 text-zinc-600 dark:text-zinc-400">
              Hold the mic, say the gist, and Evok drafts the reply. Tell it how you write so drafts sound like you.
            </p>
            <label className="mt-8 block">
              <span className="sr-only">Your writing tone</span>
              <textarea
                value={tone}
                onChange={(e) => setTone(e.target.value.slice(0, 300))}
                rows={3}
                placeholder="Warm but brief. No exclamation marks. Sign off with “— A”."
                className="w-full resize-none rounded-2xl border border-zinc-300 bg-card p-4 text-[15px] outline-none placeholder:text-zinc-400 focus:border-ink focus:ring-4 focus:ring-cherry/40 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:border-zinc-300"
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              {["Short and direct", "Friendly, casual", "Formal and precise"].map((t) => (
                <button key={t} onClick={() => setTone(t)} className="rounded-full border border-zinc-300 px-3 py-1 text-sm text-zinc-600 hover:border-ink hover:text-ink dark:border-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-100">
                  {t}
                </button>
              ))}
            </div>
            {error && <p className="mt-4 text-sm text-cherry-deep dark:text-cherry">{error}</p>}
            <div className="mt-auto flex flex-col gap-3 pt-10">
              <button onClick={() => void finish(true)} disabled={saving} className="btn-cherry py-4 text-base">
                {saving ? "Saving…" : "Open my inbox"}
              </button>
              <ShortcutLegend />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export function ShortcutLegend({ className = "" }: { className?: string }) {
  return (
    <p className={`hidden flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-zinc-500 sm:flex ${className}`}>
      <span><span className="kbd">→</span> done</span>
      <span><span className="kbd">←</span> later</span>
      <span><span className="kbd">↵</span> open</span>
      <span><span className="kbd">R</span> reply</span>
      <span><span className="kbd">Z</span> undo</span>
    </p>
  );
}

const PRACTICE_THRESHOLD = 90;

function PracticeCard({ direction, onComplete }: { direction: "left" | "right"; onComplete: () => void }) {
  const [dx, setDx] = useState(0);
  const [gone, setGone] = useState(false);
  const [dragging, setDragging] = useState(false);
  const start = useRef<number | null>(null);
  const sign = direction === "right" ? 1 : -1;
  const doneRef = useRef(onComplete);
  useEffect(() => {
    doneRef.current = onComplete;
  }, [onComplete]);

  const fly = () => {
    setGone(true);
    setDx(sign * 600);
    setTimeout(() => doneRef.current(), 260);
  };
  const flyRef = useRef(fly);
  useEffect(() => {
    flyRef.current = fly;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((direction === "right" && e.key === "ArrowRight") || (direction === "left" && e.key === "ArrowLeft")) {
        e.preventDefault();
        flyRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [direction]);

  const progress = Math.min(Math.max((dx * sign) / PRACTICE_THRESHOLD, 0), 1);
  const card = direction === "right" ? DEMO_CARDS[0] : DEMO_CARDS[1];

  return (
    <div className="relative mt-10 h-80">
      <div className={`absolute inset-0 grid place-items-center rounded-3xl border-2 border-dashed ${direction === "right" ? "border-cherry" : "border-zinc-400"}`}>
        <span className="text-sm font-extrabold uppercase tracking-wide text-zinc-400">{direction === "right" ? "Done →" : "← Later"}</span>
      </div>
      <div
        role="button"
        tabIndex={0}
        aria-label={`Practice card. Swipe ${direction}.`}
        onPointerDown={(e) => {
          start.current = e.clientX;
          setDragging(true);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => start.current !== null && setDx(e.clientX - start.current)}
        onPointerUp={() => {
          start.current = null;
          setDragging(false);
          if (dx * sign > PRACTICE_THRESHOLD) fly();
          else setDx(0);
        }}
        onPointerCancel={() => {
          start.current = null;
          setDragging(false);
          setDx(0);
        }}
        className={`${DARK_CARD} absolute inset-0 flex cursor-grab touch-pan-y select-none flex-col overflow-hidden p-6 active:cursor-grabbing`}
        style={{
          transform: `translateX(${dx}px) rotate(${dx / 22}deg)`,
          transition: dragging && !gone ? "none" : "transform 260ms cubic-bezier(0.2,0.8,0.2,1)",
          ...darkBg(direction === "right"),
        }}
      >
        <div
          className={`pointer-events-none absolute inset-0 ${direction === "right" ? "bg-cherry" : "bg-white"}`}
          style={{ opacity: progress * 0.55 }}
        />
        <div className="relative flex flex-1 flex-col">
          <DemoCardBody card={card} />
        </div>
        {dx === 0 && !gone && (
          <span
            aria-hidden
            className={`pointer-events-none absolute top-1/2 h-12 w-12 -translate-y-1/2 rounded-full border-2 border-white/60 bg-white/15 ${
              direction === "right" ? "left-10 animate-[nudge-right_1.6s_ease-in-out_infinite]" : "right-10 animate-[nudge-left_1.6s_ease-in-out_infinite]"
            }`}
          />
        )}
      </div>
      <style>{`@keyframes nudge-right{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(140px,-50%);opacity:0}}
@keyframes nudge-left{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(-140px,-50%);opacity:0}}`}</style>
    </div>
  );
}
