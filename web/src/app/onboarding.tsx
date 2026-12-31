"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api, limitMessage } from "@/lib/api";
import { WORDMARK_PATH } from "@/lib/wordmark";
import { ThemeToggle } from "./theme-switch";
import { Glow, Highlight } from "./landing";
import { Landing } from "./landing-next";
import { usePreview } from "@/lib/preview-flag";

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
      <Headline eyebrow="Signed out">
        Welcome <Highlight>back</Highlight>
      </Headline>
      <Lead>
        Your Google sign-in expired. Reconnect to keep your inbox in sync.
        Nothing you did was lost.
      </Lead>
      <div className="relative mt-8 flex flex-col items-center gap-3">
        <a
          href="/api/auth/google/start"
          className="btn-ink gap-3 px-6 py-3.5 text-base"
        >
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

// --- shared frame for every screen after sign-in (same look as the landing page, D51) ------------

/**
 * Landing-style page: soft cherry halo and rings, floating pill bar. Phones: one centred column.
 * PC (D67): a split screen, the words on the left and `side` (the thing to try) on the right.
 */
function Shell({
  children,
  side,
  step,
  onSkip,
  onBack,
  footer,
}: {
  children: React.ReactNode;
  side?: React.ReactNode;
  step?: number;
  onSkip?: () => void;
  /** D103: a step back, shown from the second step on. */
  onBack?: () => void;
  footer?: React.ReactNode;
}) {
  return (
    <div className="landing relative flex flex-1 flex-col overflow-hidden bg-zinc-50 dark:bg-black">
      <Glow />
      <header className="pt-safe relative z-10 px-3 sm:px-6">
        <div
          className={`mx-auto mt-3 flex max-w-3xl items-center ${side ? "lg:max-w-6xl" : ""} justify-between gap-3 rounded-full border border-zinc-200/80 bg-white/80 py-2 pl-5 pr-2 shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/75`}
        >
          <Wordmark className="text-[1.45rem]" />
          {step !== undefined && (
            <div
              className="flex items-center gap-1.5"
              role="img"
              aria-label={`Step ${step + 1} of 3`}
            >
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all duration-300 ${i === step ? "w-6 bg-cherry" : i < step ? "w-1.5 bg-ink dark:bg-white" : "w-1.5 bg-zinc-300 dark:bg-zinc-700"}`}
                />
              ))}
            </div>
          )}
          <div className="flex items-center gap-1">
            {onBack && (
              <button
                onClick={onBack}
                className="flex items-center gap-1 rounded-full px-3 py-2 text-sm font-medium text-zinc-600 hover:text-ink dark:text-zinc-400 dark:hover:text-white"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m15 18-6-6 6-6" />
                </svg>
                Back
              </button>
            )}
            <ThemeToggle />
            {onSkip && (
              <button
                onClick={onSkip}
                className="rounded-full px-3 py-2 text-sm font-medium text-zinc-600 hover:text-ink dark:text-zinc-400 dark:hover:text-white"
              >
                Skip
              </button>
            )}
          </div>
        </div>
      </header>
      {side ? (
        <main className="relative mx-auto flex w-full max-w-xl flex-1 flex-col px-6 pb-12 pt-8 text-center sm:pt-20 lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-center lg:gap-20 lg:px-10 lg:pb-20 lg:pt-10 lg:text-left">
          <div className="flex flex-col lg:py-10">
            <Split.Provider value>{children}</Split.Provider>
          </div>
          <div className="flex flex-col lg:min-h-[34rem] lg:justify-center lg:rounded-[2.5rem] lg:border lg:border-zinc-200/80 lg:bg-white/60 lg:p-10 lg:shadow-[0_40px_80px_-40px_rgb(10_10_11/0.3)] lg:backdrop-blur-xl dark:lg:border-zinc-800 dark:lg:bg-zinc-950/60">
            {side}
          </div>
        </main>
      ) : (
        <main className="relative mx-auto flex w-full max-w-xl flex-1 flex-col px-6 pb-12 pt-14 text-center sm:pt-20">
          {children}
        </main>
      )}
      {footer && <div className="relative">{footer}</div>}
    </div>
  );
}

/** True inside the PC split screen: words line up on the left instead of the centre. */
const Split = createContext(false);

function Headline({
  eyebrow,
  children,
}: {
  eyebrow?: string;
  children: React.ReactNode;
}) {
  const split = useContext(Split);
  return (
    <>
      {eyebrow && (
        <p
          className={`mx-auto inline-flex animate-rise items-center gap-2 self-center rounded-full ${split ? "lg:mx-0 lg:self-start" : ""} border border-zinc-200/80 bg-white px-3 py-1 text-xs font-semibold text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cherry" />
          {eyebrow}
        </p>
      )}
      {/* Two-part screens (the tutorial) are tighter on phones, so the card below shows without scrolling. */}
      <h1
        className={`animate-rise font-semibold leading-[1.04] tracking-[-0.045em] sm:text-6xl ${split ? "mt-4 text-[2.25rem] sm:mt-5 lg:text-[4.25rem] lg:leading-[1.02]" : "mt-5 text-[2.6rem]"}`}
      >
        {children}
      </h1>
    </>
  );
}

function Lead({ children }: { children: React.ReactNode }) {
  const split = useContext(Split);
  return (
    <p
      className={`mx-auto max-w-md animate-rise leading-relaxed text-zinc-600 dark:text-zinc-400 ${split ? "mt-3 text-base sm:mt-5 sm:text-lg lg:mx-0 lg:text-xl" : "mt-5 text-lg"}`}
    >
      {children}
    </p>
  );
}

function Note({
  role,
  children,
}: {
  role: "status" | "alert";
  children: React.ReactNode;
}) {
  return (
    <p
      role={role}
      className="max-w-md rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-[#ff4d6d]"
    >
      {children}
    </p>
  );
}

const PANEL =
  "rounded-[2rem] border border-zinc-200/80 bg-white text-left shadow-[0_30px_60px_-30px_rgb(10_10_11/0.25)] dark:border-zinc-800 dark:bg-zinc-950 dark:shadow-none";

const CARD =
  "rounded-[1.75rem] bg-white text-ink shadow-[0_30px_60px_-24px_rgb(10_10_11/0.3)] ring-1 ring-zinc-200/70 dark:bg-zinc-900 dark:text-white dark:ring-zinc-800";
const cardBg = (hot: boolean) => ({
  backgroundImage: hot
    ? "radial-gradient(90% 55% at 100% 0%, rgb(210 4 45 / 0.10), transparent 70%)"
    : undefined,
});

// --- importing --------------------------------------------------------------------

export function Importing({
  count,
  name,
}: {
  count: number;
  name?: string | null;
}) {
  const steps = [
    {
      label: "Gmail connected",
      sub: "Read access only. Nothing sends without your tap.",
      state: "done",
    },
    {
      label: "Reading the last 7 days",
      sub:
        count > 0
          ? `${count.toLocaleString()} conversations so far`
          : "Fetching your threads",
      state: "active",
    },
    {
      label: "Ranking by what needs you",
      sub: "A score and a one-line summary on every thread",
      state: "next",
    },
  ] as const;
  return (
    <Shell side={<ImportSteps steps={steps} />}>
      <Headline eyebrow="Setting up">
        {name ? `Hi ${name.split(" ")[0]},` : "Hi,"}
        <br />
        reading your <Highlight>inbox</Highlight>
      </Headline>
      <Lead>
        Under a minute for most inboxes. You can close the tab: it picks up
        where it left off.
      </Lead>
    </Shell>
  );
}

function ImportSteps({
  steps,
}: {
  steps: readonly {
    label: string;
    sub: string;
    state: "done" | "active" | "next";
  }[];
}) {
  return (
    <div
      className={`${PANEL} mt-10 animate-rise p-6 sm:p-7 lg:mt-0 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none dark:lg:bg-transparent`}
    >
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900"
        role="progressbar"
        aria-label="Importing your inbox"
      >
        <div className="h-full w-full animate-shimmer rounded-full bg-[linear-gradient(90deg,transparent,var(--color-cherry),transparent)] bg-[length:50%_100%] bg-no-repeat" />
      </div>
      <ol className="mt-6 space-y-5">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-4">
            <span
              className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-2xl text-sm font-bold ${
                s.state === "done"
                  ? "bg-cherry text-white"
                  : s.state === "active"
                    ? "bg-ink text-white dark:bg-white dark:text-ink"
                    : "bg-zinc-100 text-zinc-400 dark:bg-zinc-900 dark:text-zinc-600"
              }`}
            >
              {s.state === "done" ? (
                "✓"
              ) : s.state === "active" ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                ""
              )}
            </span>
            <span>
              <span
                className={`block font-bold ${s.state === "next" ? "text-zinc-400 dark:text-zinc-600" : ""}`}
              >
                {s.label}
              </span>
              <span className="mt-0.5 block text-sm text-zinc-500">
                {s.sub}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// --- tutorial ---------------------------------------------------------------------

type Step = "done" | "later" | "tone";

/** First-run walkthrough: practise both swipes on sample cards, then set an optional drafting tone. */
export function Tutorial({
  initialTone,
  onFinish,
}: {
  initialTone: string | null;
  onFinish: (tone: string | null) => void;
}) {
  const [step, setStep] = useState<Step>("done");
  const [tone, setTone] = useState(initialTone ?? "");
  // D103 (preview, ?setup=next): phones fit the practice card, a sample reply, and Back.
  const next = usePreview("setup");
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
        setError(
          limitMessage(err) ??
            "Couldn't save that. You can set it later in Settings.",
        );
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

  const toneButton = (
    <div className="mt-auto flex flex-col items-center gap-4 pt-10 lg:mt-10 lg:items-start lg:pt-0">
      <button
        onClick={() => void finish(true)}
        disabled={saving}
        className="btn-ink w-full max-w-sm py-4 text-base"
      >
        {saving ? "Saving…" : "Open my inbox"}
      </button>
      <ShortcutLegend />
    </div>
  );

  const side =
    step !== "tone" ? (
      <PracticeCard
        key={step}
        compact={next}
        direction={step === "done" ? "right" : "left"}
        onComplete={() => setStep(step === "done" ? "later" : "tone")}
      />
    ) : (
      <div className="flex flex-col">
        <div
          className={`${PANEL} mt-6 animate-rise p-5 sm:mt-10 sm:p-6 lg:mt-0`}
        >
          <label className="block">
            <span className="text-sm font-bold">Your writing tone</span>
            <textarea
              value={tone}
              onChange={(e) => setTone(e.target.value.slice(0, 300))}
              rows={3}
              placeholder="Warm but brief. No exclamation marks. Sign off with “— A”."
              className="mt-2 w-full resize-none rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-[15px] outline-none placeholder:text-zinc-400 focus:border-ink focus:bg-white focus:ring-4 focus:ring-cherry/25 dark:border-zinc-800 dark:bg-zinc-900 dark:focus:border-zinc-400 dark:focus:bg-zinc-900"
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {TONE_PRESETS.map(
              (t) => (
                <button
                  key={t}
                  onClick={() => setTone(t)}
                  aria-pressed={tone === t}
                  className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    tone === t
                      ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink"
                      : "border-zinc-200 bg-white text-zinc-600 hover:border-ink hover:text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-400 dark:hover:text-white"
                  }`}
                >
                  {t}
                </button>
              ),
            )}
          </div>
          {next && <ToneSample tone={tone} />}
        </div>
        {error && (
          <p className="mt-4 text-sm text-cherry-deep dark:text-[#ff4d6d]">
            {error}
          </p>
        )}
        <div className="flex flex-1 flex-col lg:hidden">{toneButton}</div>
      </div>
    );

  return (
    <Shell
      step={index}
      onSkip={() => void finish(false)}
      onBack={next && step !== "done" ? () => setStep(step === "tone" ? "later" : "done") : undefined}
      side={side}
    >
      <div key={step} className="flex flex-col">
        {step === "tone" ? (
          <>
            <Headline eyebrow="Optional">
              How do you{" "}
              <span className="whitespace-nowrap">
                <Highlight>sound</Highlight>
                <span className={next ? "-ml-[0.14em]" : ""}>?</span>
              </span>
            </Headline>
            <Lead>
              Tap the reply button on any card, then type or talk. Evok can also
              draft replies for you: tell it how you write so they sound like
              you.
            </Lead>
          </>
        ) : (
          <>
            <Headline
              eyebrow={step === "done" ? "Gesture 1 of 2" : "Gesture 2 of 2"}
            >
              {step === "done" ? (
                <>
                  Swipe right when
                  <br />
                  it&apos;s <Highlight>done</Highlight>
                </>
              ) : (
                <>
                  Swipe left for your <Highlight>To-do</Highlight>
                </>
              )}
            </Headline>
            <Lead>
              {step === "done"
                ? "Done archives the thread in Gmail. Changed your mind? Undo for a few seconds after."
                : "To-do keeps it in your To-do list. It stays there until you move it back."}
            </Lead>
          </>
        )}
        <SetupSteps current={index} />
        {step === "tone" && <div className="hidden lg:block">{toneButton}</div>}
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
    <div className="mt-5 border-t border-zinc-200/80 pt-4 text-left dark:border-zinc-800">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-400">Example reply</p>
      <div className="mt-2 flex items-start gap-2.5">
        <span aria-hidden className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cherry text-white">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
        </span>
        <p key={sample ?? "own"} className="animate-rise rounded-2xl rounded-tl-md bg-zinc-100 px-3.5 py-2.5 text-[14px] leading-relaxed text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {sample ?? (tone.trim() ? "Your drafts will follow what you wrote above." : "Pick a style or write your own to see how a draft could sound.")}
        </p>
      </div>
    </div>
  );
}

/** PC only: the three setup steps, so it's clear where you are and what's left. */
function SetupSteps({ current }: { current: number }) {
  const steps = [
    { title: "Swipe right", sub: "Done: archived in Gmail" },
    { title: "Swipe left", sub: "To-do: waits in your To-do list" },
    { title: "Your tone", sub: "Optional, for AI drafts" },
  ];
  return (
    <ol className="mt-12 hidden space-y-1 lg:block" aria-label="Setup steps">
      {steps.map((st, i) => (
        <li
          key={st.title}
          aria-current={i === current ? "step" : undefined}
          className={`flex items-center gap-4 rounded-2xl px-4 py-3 transition-colors ${i === current ? "bg-white shadow-[0_10px_30px_-18px_rgb(10_10_11/0.35)] ring-1 ring-zinc-200/80 dark:bg-zinc-950 dark:ring-zinc-800" : ""}`}
        >
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold ${
              i < current
                ? "bg-cherry text-white"
                : i === current
                  ? "bg-ink text-white dark:bg-white dark:text-ink"
                  : "bg-zinc-100 text-zinc-400 dark:bg-zinc-900 dark:text-zinc-600"
            }`}
          >
            {i < current ? "✓" : i + 1}
          </span>
          <span>
            <span
              className={`block font-semibold ${i > current ? "text-zinc-400 dark:text-zinc-600" : ""}`}
            >
              {st.title}
            </span>
            <span className="block text-sm text-zinc-500">{st.sub}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function DemoCardBody({ card }: { card: (typeof DEMO_CARDS)[number] }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="flex flex-wrap gap-1.5">
          {card.tone === "cherry" && (
            <span className="rounded-full bg-cherry px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-white">
              High priority
            </span>
          )}
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            {card.tag}
          </span>
          {card.due && (
            <span className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-white dark:bg-white dark:text-ink">
              {card.due}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-1 text-sm text-zinc-500">
          {card.tone === "cherry" && (
            <span className="h-2 w-2 rounded-full bg-cherry" />
          )}
          9:41 AM
        </span>
      </div>
      <div className="mt-auto">
        <p className="text-[15px] font-semibold text-zinc-500 dark:text-zinc-400">
          {card.from}
        </p>
        <p className="mt-1.5 text-[1.4rem] font-semibold leading-[1.15] tracking-[-0.035em]">
          {card.subject}
        </p>
        <p className="mt-3 rounded-2xl bg-zinc-50 p-3.5 text-[14px] leading-snug text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400">
          {card.summary}
        </p>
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
  compact,
}: {
  direction: "left" | "right";
  onComplete: () => void;
  /** D103: a shorter card on phones, so the buttons and hint fit on the first screen. */
  compact?: boolean;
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
      if (
        (direction === "right" && e.key === "ArrowRight") ||
        (direction === "left" && e.key === "ArrowLeft")
      ) {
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
    <div className={`animate-rise sm:mt-10 lg:mt-0 ${compact ? "mt-5" : "mt-6"}`}>
      <div className={`relative mx-auto max-w-sm text-left sm:h-80 lg:h-96 ${compact ? "h-[13.5rem]" : "h-72"}`}>
        <div
          className={`absolute -inset-3 grid rounded-[2.25rem] border-2 border-dashed px-6 ${
            direction === "right"
              ? "place-items-center justify-end border-cherry/50 bg-cherry/5"
              : "place-items-center justify-start border-zinc-300 bg-white/60 dark:border-zinc-700 dark:bg-zinc-950/60"
          }`}
        >
          <span
            className={`text-xs font-extrabold uppercase tracking-wide ${direction === "right" ? "text-cherry" : "text-zinc-400"}`}
          >
            {direction === "right" ? "Done →" : "← To-do"}
          </span>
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
          onPointerMove={(e) =>
            start.current !== null && setDx(e.clientX - start.current)
          }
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
          className={`${CARD} absolute inset-0 flex cursor-grab touch-pan-y select-none flex-col overflow-hidden p-6 active:cursor-grabbing`}
          style={{
            transform: `translateX(${dx}px) rotate(${dx / 22}deg)`,
            transition:
              dragging && !gone
                ? "none"
                : "transform 260ms cubic-bezier(0.2,0.8,0.2,1)",
            ...cardBg(direction === "right"),
          }}
        >
          <div
            className={`pointer-events-none absolute inset-0 ${direction === "right" ? "bg-cherry" : "bg-zinc-400"}`}
            style={{ opacity: progress * 0.16 }}
          />
          <div className="relative flex flex-1 flex-col">
            <DemoCardBody card={card} />
          </div>
          {dx === 0 && !gone && (
            <span
              aria-hidden
              className={`pointer-events-none absolute top-1/2 h-12 w-12 -translate-y-1/2 rounded-full border-2 border-cherry/50 bg-cherry/10 ${
                direction === "right"
                  ? "left-10 animate-[nudge-right_1.6s_ease-in-out_infinite]"
                  : "right-10 animate-[nudge-left_1.6s_ease-in-out_infinite]"
              }`}
            />
          )}
        </div>
        <style>{`@keyframes nudge-right{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(140px,-50%);opacity:0}}
@keyframes nudge-left{0%,100%{transform:translate(0,-50%);opacity:0}20%{opacity:1}70%{transform:translate(-140px,-50%);opacity:0}}`}</style>
      </div>
      <div className={`flex items-center justify-center gap-5 sm:mt-8 ${compact ? "mt-5" : "mt-8"}`}>
        <button
          type="button"
          onClick={() => direction === "left" && fly()}
          disabled={direction !== "left"}
          aria-label="To-do"
          className="grid h-14 w-14 place-items-center rounded-full bg-white text-lg font-bold shadow-round transition-transform enabled:hover:scale-105 disabled:opacity-35 dark:bg-zinc-900"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => direction === "right" && fly()}
          disabled={direction !== "right"}
          aria-label="Done"
          className="grid h-14 w-14 place-items-center rounded-full bg-cherry text-lg font-bold text-white shadow-round transition-transform enabled:hover:scale-105 disabled:opacity-35"
        >
          ✓
        </button>
      </div>
      <p className={`text-sm text-zinc-500 sm:mt-4 ${compact ? "mt-3" : "mt-4"}`}>
        Drag the card{" "}
        <span className="hidden sm:inline">
          or press{" "}
          <span className="kbd">{direction === "right" ? "→" : "←"}</span>
        </span>
        <span className="sm:hidden">
          or tap {direction === "right" ? "✓" : "←"}
        </span>
      </p>
    </div>
  );
}
