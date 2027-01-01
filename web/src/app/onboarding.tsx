"use client";

import { Alien } from "./alien";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { api, limitMessage } from "@/lib/api";
import { WORDMARK_PATH } from "@/lib/wordmark";
import { Landing } from "./landing-next";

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

/**
 * The Evok wordmark (PRD D49): "Evok" drawn in square pixel blocks, two blocks thick with stepped
 * corners, in cherry. One SVG path on a 27 x 8 grid, so it stays crisp at any size. Size it with a
 * text size class (it is 0.78em tall); colour follows `text-*` (cherry by default).
 */

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center text-[1.65rem] leading-none text-cherry ${className}`}
    >
      <svg
        role="img"
        aria-label="Evok"
        viewBox="0 0 27 8"
        shapeRendering="crispEdges"
        style={{ height: "0.78em", width: "auto" }}
        fill="currentColor"
      >
        <path d={WORDMARK_PATH} />
      </svg>
    </span>
  );
}

export function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="h-[18px] w-[18px]">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}

// --- welcome ----------------------------------------------------------------------

const DEMO_CARDS = [
  {
    from: "Priya Natarajan",
    subject: "Contract redlines — need your yes by Thu",
    tag: "Action",
    due: "Due Thu",
    tone: "cherry",
    summary:
      "Legal flagged clause 4.2. Priya needs your approval before Thursday’s signing.",
  },
  {
    from: "Flight desk",
    subject: "Gate change: now departing B14",
    tag: "FYI",
    due: null,
    tone: "plain",
    summary: "Your Thursday flight now leaves at 7:45 PM from B14. Seat 2A.",
  },
  {
    from: "Weekly Digest",
    subject: "12 things we shipped this week",
    tag: "Promo",
    due: null,
    tone: "plain",
    summary: "Product newsletter. Low priority: one tap clears all of these.",
  },
] as const;

export function Welcome({
  error,
  reauth,
  notice,
  footer,
}: {
  error?: string;
  reauth?: boolean;
  notice?: string;
  footer?: React.ReactNode;
}) {
  // Signed-out visitors get the full landing page; someone whose Google sign-in expired gets the short reconnect screen.
  if (!reauth) return <Landing error={error} notice={notice} footer={footer} />;
  return (
    <Shell footer={footer}>
      <Headline>Welcome back.</Headline>
      <Lead>
        Your Google sign-in expired. Reconnect to keep your inbox in sync.
        Nothing you did was lost.
      </Lead>
      <div className="relative mt-10 flex flex-col gap-3">
        <a href="/api/auth/google/start" className={`${BIG} bg-white text-black hover:bg-zinc-200`}>
          <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
            <GoogleMark />
          </span>
          Reconnect Gmail
        </a>
        {notice && <Note role="status">{notice}</Note>}
        {error && <Note role="alert">{error}</Note>}
      </div>
    </Shell>
  );
}

// --- shared frame for every screen after sign-in (D107) ------------------------------------------

/**
 * D107: onboarding looks like Netflix's and Spotify's: always black, one column, a thin progress
 * bar with Back and Skip, plain bold headlines, and one big button pinned at the bottom. No
 * badges, highlight pills or halos.
 */
function Shell({
  children,
  step,
  onSkip,
  onBack,
  cta,
  footer,
}: {
  children: React.ReactNode;
  /** 0-2 inside the tutorial; leave out for the import and reconnect screens. */
  step?: number;
  onSkip?: () => void;
  onBack?: () => void;
  /** The main button, pinned to the bottom of the screen. */
  cta?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div data-theme="dark" className="relative flex min-h-dvh flex-1 flex-col bg-black text-white">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(70%_100%_at_50%_0%,rgb(210_4_45/0.18),transparent)]" />
      <header className="pt-safe relative z-10 mx-auto w-full max-w-md px-4">
        <div className="flex h-14 items-center gap-3">
          {step === undefined ? (
            <Wordmark className="ml-2 text-[1.35rem]" />
          ) : (
            <button
              onClick={onBack}
              disabled={!onBack}
              aria-label="Back"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/10 disabled:invisible"
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
          )}
          {step !== undefined ? (
            <div className="flex flex-1 gap-1.5" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step + 1}>
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
                  <span className={`block h-full rounded-full bg-cherry transition-[width] duration-500 ${i <= step ? "w-full" : "w-0"}`} />
                </span>
              ))}
            </div>
          ) : (
            <span className="flex-1" />
          )}
          {onSkip && (
            <button onClick={onSkip} className="shrink-0 rounded-full px-3 py-2 text-sm font-semibold text-zinc-400 transition hover:text-white">
              Skip
            </button>
          )}
        </div>
      </header>
      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col px-6 pb-6 pt-5 sm:pt-12">{children}</main>
      {cta && (
        <div className="pb-safe sticky bottom-0 z-10 mx-auto w-full max-w-md bg-gradient-to-t from-black from-60% to-transparent px-6 pb-6 pt-8">{cta}</div>
      )}
      {footer && <div className="relative">{footer}</div>}
    </div>
  );
}

function Headline({ children }: { children: React.ReactNode }) {
  return <h1 className="animate-rise text-[2rem] font-bold leading-[1.08] tracking-[-0.035em] sm:text-[2.6rem]">{children}</h1>;
}

function Lead({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 animate-rise text-[15px] leading-relaxed text-zinc-400 sm:text-base">{children}</p>;
}

function Note({ role, children }: { role: "status" | "alert"; children: React.ReactNode }) {
  return (
    <p role={role} className="mt-4 rounded-2xl bg-cherry/15 px-4 py-3 text-sm text-[#ff6b85]">
      {children}
    </p>
  );
}

/** The big bottom button: cherry for the main action, white for the To-do step. */
const BIG = "flex h-14 w-full items-center justify-center gap-2 rounded-full text-base font-bold transition active:scale-[0.98] disabled:opacity-60";

// --- importing --------------------------------------------------------------------

export function Importing({ count, name }: { count: number; name?: string | null }) {
  const steps = [
    { label: "Gmail connected", sub: "Read access only. Nothing is sent without your tap.", state: "done" },
    { label: "Reading the last 7 days", sub: count > 0 ? `${count.toLocaleString()} conversations so far` : "Fetching your conversations", state: "active" },
    { label: "Ranking what needs you", sub: "A score and a one-line summary for each one", state: "next" },
  ] as const;
  return (
    <Shell>
      {/* D114: the alien waves hello while the inbox loads. */}
      <Alien pose="full" mood="waving" className="-ml-2 mb-4 h-24 w-24 animate-rise text-cherry" />
      <Headline>{name ? `Setting up, ${name.split(" ")[0]}.` : "Setting up your inbox."}</Headline>
      <Lead>Most inboxes take under a minute. You can close this tab; it carries on where it left off.</Lead>
      <div className="mt-10 h-1 w-full overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Importing your inbox">
        <div className="h-full w-full animate-shimmer rounded-full bg-[linear-gradient(90deg,transparent,var(--color-cherry),transparent)] bg-[length:50%_100%] bg-no-repeat" />
      </div>
      <ol className="mt-8 space-y-6">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-4">
            <span
              className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                s.state === "done" ? "bg-cherry text-white" : s.state === "active" ? "bg-white text-black" : "bg-white/10 text-zinc-500"
              }`}
            >
              {s.state === "done" ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m5 12.5 4.5 4.5L19 7" />
                </svg>
              ) : s.state === "active" ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : null}
            </span>
            <span>
              <span className={`block font-semibold ${s.state === "next" ? "text-zinc-500" : ""}`}>{s.label}</span>
              <span className="mt-0.5 block text-sm text-zinc-500">{s.sub}</span>
            </span>
          </li>
        ))}
      </ol>
    </Shell>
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
  const card = useRef<{ fly: () => void } | null>(null);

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
  const back = step === "done" ? undefined : () => setStep(step === "tone" ? "later" : "done");

  const cta =
    step === "tone" ? (
      <button onClick={() => void finish(true)} disabled={saving} className={`${BIG} bg-cherry text-white hover:bg-cherry-deep`}>
        {saving ? "Saving…" : "Open my inbox"}
      </button>
    ) : step === "done" ? (
      <button onClick={() => card.current?.fly()} className={`${BIG} bg-cherry text-white hover:bg-cherry-deep`}>
        Done
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </button>
    ) : (
      <button onClick={() => card.current?.fly()} className={`${BIG} bg-white text-black hover:bg-zinc-200`}>
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        To-do
      </button>
    );

  return (
    <Shell step={index} onSkip={() => void finish(false)} onBack={back} cta={cta}>
      <div key={step} className="flex flex-1 flex-col">
        {step === "tone" ? (
          <>
            {/* D114: the last step, so the alien celebrates. */}
            <Alien pose="full" mood="celebrating" className="-ml-2 mb-3 h-24 w-24 animate-rise text-cherry" />
            <Headline>How should your replies sound?</Headline>
            <Lead>Evok can draft replies for you. Pick a style or describe your own. You can change it any time in Settings.</Lead>
            <div className="mt-7 animate-rise">
              <textarea
                value={tone}
                onChange={(e) => setTone(e.target.value.slice(0, 300))}
                rows={3}
                aria-label="Your writing tone"
                placeholder="Warm but brief. No exclamation marks."
                className="w-full resize-none rounded-2xl border border-white/10 bg-white/[0.06] p-4 text-[15px] text-white outline-none placeholder:text-zinc-500 focus:border-white/40 focus:bg-white/[0.09]"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {TONE_PRESETS.map((t) => (
                  <button
                    key={t}
                    onClick={() => setTone(t)}
                    aria-pressed={tone === t}
                    className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${tone === t ? "bg-white text-black" : "bg-white/10 text-zinc-300 hover:bg-white/15 hover:text-white"}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <ToneSample tone={tone} />
              {error && <Note role="alert">{error}</Note>}
            </div>
          </>
        ) : (
          <>
            <Headline>{step === "done" ? "Swipe right when it’s done." : "Swipe left to do it later."}</Headline>
            <Lead>
              {step === "done"
                ? "Done archives it in Gmail. Changed your mind? Undo is there for a few seconds."
                : "It moves to your To-do list and waits there until you’re ready."}
            </Lead>
            <PracticeCard ref={card} key={step} direction={step === "done" ? "right" : "left"} onComplete={() => setStep(step === "done" ? "later" : "tone")} />
          </>
        )}
      </div>
    </Shell>
  );
}

/** D103: the three tone presets, shared with Settings. */
export const TONE_PRESETS = ["Short and direct", "Friendly, casual", "Formal and precise"] as const;

/** Fixed example replies, one per preset: they only show the idea and are never sent to the AI. */
const TONE_SAMPLES: Record<string, string> = {
  "Short and direct": "Thursday works. I'll sign it by 5.",
  "Friendly, casual": "Hey Priya! Thursday's great, I'll get it signed before 5. Thanks for the heads-up.",
  "Formal and precise": "Dear Priya, thank you for the update. I will review clause 4.2 and sign by 5 pm on Thursday. Kind regards.",
};

/** D103: a sample reply under the tone box, so the choice is easy to picture. */
export function ToneSample({ tone }: { tone: string }) {
  const sample = TONE_SAMPLES[tone.trim()];
  return (
    <div className="mt-6 text-left">
      <p className="text-xs font-semibold text-zinc-500">Example reply</p>
      <p
        key={sample ?? "own"}
        className="mt-2 animate-rise rounded-2xl rounded-tl-md bg-zinc-100 px-4 py-3 text-[14px] leading-relaxed text-zinc-700 dark:bg-white/[0.06] dark:text-zinc-200"
      >
        {sample ?? (tone.trim() ? "Your drafts will follow what you wrote above." : "Pick a style above to see how a draft could sound.")}
      </p>
    </div>
  );
}

/** A sample card in the inbox's own style: black glass with a cherry glow for the urgent one. */
function DemoCardBody({ card }: { card: (typeof DEMO_CARDS)[number] }) {
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-wrap gap-1.5">
          {card.tone === "cherry" && <span className="rounded-full bg-cherry px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-white">High priority</span>}
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-zinc-200">{card.tag}</span>
          {card.due && <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-black">{card.due}</span>}
        </span>
        <span className="shrink-0 text-sm text-zinc-400">9:41</span>
      </div>
      <div className="mt-auto">
        <p className="text-[15px] font-semibold text-zinc-400">{card.from}</p>
        <p className="mt-1 text-[1.35rem] font-bold leading-[1.15] tracking-[-0.03em] text-white">{card.subject}</p>
        <p className="mt-2.5 text-[14px] leading-snug text-zinc-400">{card.summary}</p>
      </div>
    </>
  );
}

export function ShortcutLegend({ className = "" }: { className?: string }) {
  return (
    <p
      className={`hidden flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-zinc-500 sm:flex ${className}`}
    >
      <span>
        <span className="kbd">→</span> done
      </span>
      <span>
        <span className="kbd">←</span> to-do
      </span>
      <span>
        <span className="kbd">↵</span> open
      </span>
      <span>
        <span className="kbd">R</span> reply
      </span>
      <span>
        <span className="kbd">Z</span> undo
      </span>
    </p>
  );
}

const PRACTICE_THRESHOLD = 90;

function PracticeCard({
  direction,
  onComplete,
  ref,
}: {
  direction: "left" | "right";
  onComplete: () => void;
  /** Lets the big bottom button fly the card, as a swipe would. */
  ref?: React.Ref<{ fly: () => void }>;
}) {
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
    if (gone) return;
    setGone(true);
    setDx(sign * 600);
    setTimeout(() => doneRef.current(), 260);
  };
  const flyRef = useRef(fly);
  useEffect(() => {
    flyRef.current = fly;
  });
  useImperativeHandle(ref, () => ({ fly: () => flyRef.current() }), []);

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
    <div className="mt-7 animate-rise">
      <div className="relative h-64 text-left sm:h-72">
        {/* What the swipe does, shown behind the card as it moves away. */}
        <div
          aria-hidden
          className={`absolute inset-0 flex items-center rounded-[1.75rem] px-7 text-lg font-bold ${direction === "right" ? "justify-start bg-cherry/20 text-[#ff6b85]" : "justify-end bg-white/[0.07] text-zinc-200"}`}
          style={{ opacity: progress }}
        >
          {direction === "right" ? "Done" : "To-do"}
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
          className="absolute inset-0 flex cursor-grab touch-pan-y select-none flex-col overflow-hidden rounded-[1.75rem] bg-zinc-900 p-6 ring-1 ring-white/10 active:cursor-grabbing"
          style={{
            transform: `translateX(${dx}px) rotate(${dx / 22}deg)`,
            transition: dragging && !gone ? "none" : "transform 260ms cubic-bezier(0.2,0.8,0.2,1)",
            backgroundImage:
              direction === "right"
                ? "radial-gradient(120% 80% at 100% 0%, rgb(210 4 45 / 0.45), transparent 60%)"
                : "radial-gradient(120% 80% at 0% 0%, rgb(255 255 255 / 0.06), transparent 60%)",
          }}
        >
          <div className="relative flex flex-1 flex-col">
            <DemoCardBody card={card} />
          </div>
          {dx === 0 && !gone && (
            <span
              aria-hidden
              className={`pointer-events-none absolute top-1/2 h-12 w-12 -translate-y-1/2 rounded-full border-2 border-white/40 bg-white/10 ${
                direction === "right" ? "left-10 animate-[nudge-right_1.6s_ease-in-out_infinite]" : "right-10 animate-[nudge-left_1.6s_ease-in-out_infinite]"
              }`}
            />
          )}
        </div>
        <style>{`@keyframes nudge-right{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(140px,-50%);opacity:0}}
@keyframes nudge-left{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(-140px,-50%);opacity:0}}`}</style>
      </div>
      <p className="mt-4 text-center text-sm text-zinc-500">
        Swipe the card {direction}
        <span className="hidden sm:inline">
          {" "}
          or press <span className="kbd">{direction === "right" ? "→" : "←"}</span>
        </span>
      </p>
    </div>
  );
}
