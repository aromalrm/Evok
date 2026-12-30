"use client";

import { useCallback, useEffect, useState } from "react";
import { Alien } from "./alien";
import { CookieNotice } from "./cookie-notice";
import { FooterWordmark } from "./footer-wordmark";
import {
  Faq,
  Glow,
  Highlight,
  PairPanels,
  Phone,
  PhoneStack,
  PROMISES,
  SIGN_IN,
  Sorted,
  STACK,
  StickyStart,
  TopBar,
  useReveal,
} from "./landing";
import { GoogleMark } from "./onboarding";

/*
 * D98 (preview): the landing page, redesigned in five places. It reuses the current page's phone,
 * panels and FAQ. Served at /preview/landing only, until the developer approves; then it replaces
 * `Landing` and the preview route goes.
 *   1. Hero: the alien beside the swiping phone, saying what each card is; Done and To-do labels
 *      light up with each swipe.
 *   2. How it works: one step strip with a small live demo per step; the alien walks along it.
 *   3. One width (WIDE) and one vertical rhythm for every section.
 *   4. Your data: one cherry promise panel instead of six boxes.
 *   5. Closing: the whole phone shows; the footer wordmark sits closer.
 */

const WIDE = "mx-auto w-full max-w-6xl";
const SECTION = "px-4 py-14 sm:px-6 sm:py-20";

export function LandingNext({
  error,
  notice,
  footer,
}: {
  error?: string;
  notice?: string;
  footer?: React.ReactNode;
}) {
  const root = useReveal();
  return (
    <div
      ref={root}
      className="landing flex flex-1 flex-col bg-zinc-50 dark:bg-black"
    >
      <TopBar />
      <CookieNotice />
      <main>
        <Hero error={error} notice={notice} />
        <Steps />
        <Sorted />
        <PairPanels />
        <PromisePanel />
        <Faq />
        <Closing />
      </main>
      <div className="overflow-hidden bg-zinc-50 dark:bg-black">
        <FooterWordmark compact />
        <div data-start-end className="mt-10">
          {footer}
        </div>
      </div>
      <StickyStart />
    </div>
  );
}

function StartButton({ className = "" }: { className?: string }) {
  return (
    <a
      href={SIGN_IN}
      data-start
      className={`btn-ink gap-3 px-6 py-3.5 text-base ${className}`}
    >
      <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
        <GoogleMark />
      </span>
      Continue with Google
    </a>
  );
}

// --- 1. hero ------------------------------------------------------------------------------------

/** What the alien says about each demo card: Evok's own read of it. */
const SAYS: Record<string, string> = {
  "Priya Natarajan": "Needs your yes by Thursday. Top of the stack.",
  Spotify: "Just for fun. Swipe it away.",
  Snapchat: "Low priority. Cleared with the others.",
  Netflix: "Low priority. Waits at the end.",
  "Flight desk": "Gate changed to B14. Worth knowing.",
  Airbnb: "Check-in Friday. Door code inside.",
  Uber: "A receipt. Nothing to do.",
  Swiggy: "Arriving in 12 minutes.",
  Amazon: "Someone needs to sign for it today.",
  LinkedIn: "Weekly round-up. Low priority.",
};

function Hero({ error, notice }: { error?: string; notice?: string }) {
  const [state, setState] = useState({ top: 0, leaving: false });
  const onState = useCallback(
    (s: { top: number; leaving: boolean }) => setState(s),
    [],
  );
  const card = STACK[state.top % STACK.length];
  const side = state.top % 2 === 0 ? "done" : "todo";
  return (
    <section
      id="top"
      className="relative overflow-hidden px-6 pt-16 text-center sm:pt-24"
    >
      <Glow />
      <h1 className="relative mx-auto max-w-3xl text-[2.9rem] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-7xl">
        Email, sorted before
        <br className="hidden sm:block" /> you <Highlight>open it</Highlight>
      </h1>
      <p className="relative mx-auto mt-6 max-w-md text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">
        Evok reads your Gmail, ranks what matters, and hands it to you one card
        at a time. Swipe right when it&apos;s done, left for To-do.
      </p>
      <div className="relative mt-8 flex flex-col items-center gap-3">
        <StartButton />
        <span className="text-sm text-zinc-500">
          Free while in beta · Works on any phone
        </span>
        {notice && (
          <p
            role="status"
            className="max-w-md rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-[#ff4d6d]"
          >
            {notice}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="max-w-md rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-[#ff4d6d]"
          >
            {error}
          </p>
        )}
      </div>

      <div className="relative mx-auto mt-24 grid max-w-5xl items-center pb-16 sm:mt-16 sm:pb-24 lg:grid-cols-[1fr_330px_1fr] lg:gap-10">
        {/* Left: To-do. Lights up when the card goes left. */}
        <SwipeLabel
          dir="left"
          on={state.leaving && side === "todo"}
          title="To-do"
          body="Swipe left. It comes back when you say, and Evok keeps the task."
        />
        <div className="relative mx-auto w-[78%] max-w-[330px] lg:w-full">
          {/* The alien, reading over your shoulder. */}
          <div
            aria-hidden
            className="absolute -top-[5.5rem] right-0 z-20 flex flex-col items-end sm:-right-24 sm:-top-10"
          >
            <div
              key={state.top}
              className="mb-1 max-w-[210px] animate-rise rounded-2xl rounded-br-md bg-white px-3.5 py-2.5 text-left text-[13px] leading-snug shadow-float ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:ring-zinc-800"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wide text-cherry dark:text-[#ff4d6d]">
                {card.tag}
              </span>
              {SAYS[card.from] ?? card.summary}
            </div>
            <Alien
              mood={state.leaving ? "thinking" : "idle"}
              className="alien-solo h-10 w-10 animate-[float_3.2s_ease-in-out_infinite] sm:h-14 sm:w-14 text-cherry motion-reduce:animate-none"
            />
          </div>
          <Phone>
            <PhoneStack onState={onState} dim />
          </Phone>
        </div>
        <SwipeLabel
          dir="right"
          on={state.leaving && side === "done"}
          title="Done"
          body="Swipe right. Archived in Gmail, with undo for a few seconds."
        />
      </div>
    </section>
  );
}

function SwipeLabel({
  dir,
  on,
  title,
  body,
}: {
  dir: "left" | "right";
  on: boolean;
  title: string;
  body: string;
}) {
  return (
    <div
      className={`hidden lg:flex ${dir === "left" ? "justify-end text-right" : "justify-start text-left"}`}
    >
      <div
        className={`max-w-[230px] rounded-3xl p-5 transition duration-300 ${on ? "bg-white shadow-float ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800" : "opacity-60"}`}
      >
        <p
          className={`flex items-center gap-2 text-2xl font-semibold tracking-[-0.03em] ${dir === "left" ? "justify-end" : ""}`}
        >
          {dir === "left" && <Arrow dir="left" on={on} />}
          {title}
          {dir === "right" && <Arrow dir="right" on={on} />}
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          {body}
        </p>
      </div>
    </div>
  );
}

function Arrow({ dir, on }: { dir: "left" | "right"; on: boolean }) {
  return (
    <span
      className={`grid h-8 w-8 place-items-center rounded-full transition ${on ? (dir === "right" ? "bg-emerald-500 text-white" : "bg-sky-500 text-white") : "bg-zinc-200 text-zinc-500 dark:bg-zinc-800"}`}
    >
      <svg
        viewBox="0 0 24 24"
        className={`h-4 w-4 ${dir === "left" ? "rotate-180" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </span>
  );
}

// --- 2. how it works: the step strip --------------------------------------------------------------

const STEP_TEXT = [
  {
    title: "Connect Gmail",
    body: "Sign in with Google. Your last week is ready in seconds.",
  },
  {
    title: "Swipe",
    body: "Right is done, left is to-do. Every swipe has undo.",
  },
  {
    title: "Reply by voice",
    body: "Say your points. Evok drafts it in your tone.",
  },
  {
    title: "Ask your inbox",
    body: "“When is my flight?” Answers cite the email.",
  },
];

function Steps() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(
      () => setActive((a) => (a + 1) % STEP_TEXT.length),
      2800,
    );
    return () => clearInterval(t);
  }, []);
  return (
    <section
      id="how"
      className={`scroll-mt-24 text-center ${SECTION} pt-24 sm:pt-32`}
    >
      <h2 className="reveal mx-auto max-w-3xl text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-6xl">
        One stack,{" "}
        <span className="text-cherry dark:text-[#ff4d6d]">every inbox,</span>{" "}
        always ranked.
      </h2>
      <p className="reveal mx-auto mt-5 max-w-lg text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">
        Up to three Gmail accounts in one card stack. Evok reads, ranks and
        summarises, so the most important email is always on top.
      </p>
      <ol
        className={`reveal relative mt-14 grid gap-3 text-left sm:grid-cols-2 lg:grid-cols-4 ${WIDE}`}
      >
        {/* The track the alien walks along (wide screens). */}
        <span
          aria-hidden
          className="absolute left-[12.5%] right-[12.5%] top-[54px] hidden border-t-2 border-dashed border-cherry/25 lg:block"
        />
        <span
          aria-hidden
          className="absolute top-0 z-10 hidden -translate-x-1/2 transition-[left] duration-700 ease-[cubic-bezier(0.3,1.3,0.5,1)] lg:block"
          style={{ left: `${12.5 + active * 25}%` }}
        >
          <Alien className="alien-solo h-9 w-9 text-cherry" />
        </span>
        {STEP_TEXT.map((s, i) => (
          <li
            key={s.title}
            onMouseEnter={() => setActive(i)}
            className={`relative flex flex-col rounded-[1.75rem] border bg-white p-5 transition duration-300 lg:mt-[72px] dark:bg-zinc-950 ${
              active === i
                ? "border-cherry/40 shadow-float dark:border-cherry/50"
                : "border-zinc-200/80 dark:border-zinc-800"
            }`}
          >
            <span
              className={`absolute -top-3 left-5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${active === i ? "bg-cherry text-white" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-900"}`}
            >
              0{i + 1}
            </span>
            <div
              aria-hidden
              className="mt-2 grid h-24 place-items-center overflow-hidden rounded-2xl bg-zinc-50 dark:bg-zinc-900"
            >
              <StepDemo i={i} on={active === i} />
            </div>
            <p className="mt-4 font-bold">{s.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
              {s.body}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A tiny live picture of each step. Plays while its step is the active one. */
function StepDemo({ i, on }: { i: number; on: boolean }) {
  const play = on ? "" : "[animation-play-state:paused]";
  if (i === 0)
    return (
      <div className="w-[78%] text-left">
        <div className="flex items-center gap-2 text-[11px] font-semibold">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-white shadow-sm ring-1 ring-zinc-200 dark:ring-zinc-700">
            <GoogleMark />
          </span>
          Importing your week…
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            className={`h-full w-full origin-left animate-[fill_2.6s_ease-out_infinite] rounded-full bg-cherry ${play}`}
          />
        </div>
      </div>
    );
  if (i === 1)
    return (
      <div className="relative h-14 w-24">
        <div
          className="absolute inset-0 rounded-xl bg-zinc-200 dark:bg-zinc-800"
          style={{ transform: "translateY(6px) scale(0.92)" }}
        />
        <div
          className={`absolute inset-0 animate-[swipe-demo_2.8s_ease-in-out_infinite] rounded-xl bg-gradient-to-br from-[#ef4870] to-[#c3123c] p-2 text-left text-[9px] font-bold text-white shadow-card ${play}`}
        >
          Priya
          <span className="mt-1 block h-1.5 w-12 rounded-full bg-white/60" />
          <span className="mt-1 block h-1.5 w-8 rounded-full bg-white/40" />
        </div>
      </div>
    );
  if (i === 2)
    return (
      <div className="flex h-10 items-center gap-[3px]">
        {[0.5, 0.8, 0.4, 1, 0.6, 0.9, 0.3, 0.7, 0.5, 0.85, 0.45].map((h, k) => (
          <span
            key={k}
            className={`w-[5px] origin-center animate-[wave_0.9s_ease-in-out_infinite] rounded-full bg-cherry ${play}`}
            style={{ height: `${h * 100}%`, animationDelay: `${k * 70}ms` }}
          />
        ))}
      </div>
    );
  return (
    <div className="w-[82%] space-y-1.5 text-left text-[11px]">
      <div className="ml-auto w-fit rounded-xl rounded-br-sm bg-ink px-2.5 py-1.5 font-medium text-white dark:bg-white dark:text-ink">
        When is my flight?
      </div>
      <div
        className={`w-fit animate-[rise_0.5s_ease-out_both] rounded-xl rounded-bl-sm bg-white px-2.5 py-1.5 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700 ${on ? "" : "opacity-0"}`}
      >
        Thu 7:45 PM, gate B14 <span className="text-cherry">· Flight desk</span>
      </div>
    </div>
  );
}

// --- 4. your data: one promise panel ---------------------------------------------------------------

function PromisePanel() {
  return (
    <section id="privacy" className={`scroll-mt-24 ${SECTION}`}>
      <div
        className={`reveal relative grid gap-10 overflow-hidden rounded-[2.25rem] bg-cherry p-8 text-white sm:p-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 ${WIDE}`}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl"
        />
        <div className="relative">
          <div aria-hidden className="relative h-20 w-20">
            <Alien className="h-16 w-16 text-white" />
            {/* A pixel padlock the alien holds. */}
            <svg
              viewBox="0 0 7 8"
              shapeRendering="crispEdges"
              className="absolute -bottom-1 right-0 h-9 w-8 drop-shadow-[0_6px_10px_rgb(0_0_0/0.25)]"
            >
              <path d="M2 0h3v1H2zM1 1h1v2H1zM5 1h1v2H5z" fill="#fff" />
              <path d="M0 3h7v5H0z" fill="#fff" />
              <path d="M3 4h1v2H3z" fill="#a10022" />
            </svg>
          </div>
          <p className="mt-6 text-sm font-semibold uppercase tracking-[0.14em] text-white/70">
            Your data
          </p>
          <h2 className="mt-2 text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
            Your mail
            <br />
            stays yours.
          </h2>
          <p className="mt-5 max-w-sm leading-relaxed text-white/80">
            Evok works for you, not for advertisers. Here is exactly what we
            promise.
          </p>
          <a
            href="/privacy"
            className="mt-7 inline-flex rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-cherry-deep transition hover:-translate-y-0.5"
          >
            Read the privacy policy
          </a>
        </div>
        <ul className="relative divide-y divide-white/15 self-center">
          {PROMISES.map(([t, d]) => (
            <li key={t} className="flex gap-4 py-4 first:pt-0 last:pb-0">
              <span
                aria-hidden
                className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white text-cherry"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
              </span>
              <div>
                <p className="text-lg font-semibold tracking-[-0.02em]">{t}</p>
                <p className="mt-0.5 text-sm leading-relaxed text-white/75">
                  {d}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// --- 5. closing ----------------------------------------------------------------------------------

function Closing() {
  return (
    <section className="px-4 pb-6 sm:px-6">
      <div
        className={`reveal relative grid items-center gap-10 overflow-hidden rounded-[2.25rem] border border-zinc-200/80 bg-white p-8 sm:p-12 lg:grid-cols-[1.1fr_0.9fr] dark:border-zinc-800 dark:bg-zinc-950 ${WIDE}`}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-40 right-0 h-[28rem] w-[28rem] rounded-full bg-[radial-gradient(closest-side,rgb(210_4_45/0.16),transparent)]"
        />
        <div className="relative text-center lg:text-left">
          <h2 className="text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-6xl">
            You decide.
            <br />
            Evok does{" "}
            <span className="text-cherry dark:text-[#ff4d6d]">
              the sorting.
            </span>
          </h2>
          <p className="mx-auto mt-5 max-w-sm text-lg leading-relaxed text-zinc-600 lg:mx-0 dark:text-zinc-400">
            Your first ranked stack is ready a minute after you sign in.
          </p>
          <div className="mt-8 flex flex-col items-center gap-3 lg:items-start">
            <StartButton />
            <span className="text-sm text-zinc-500">
              Free while in beta · Gmail · Up to 3 accounts
            </span>
          </div>
        </div>
        <div className="relative mx-auto w-[70%] max-w-[280px]">
          <Phone>
            <PhoneStack start={5} dim />
          </Phone>
        </div>
      </div>
    </section>
  );
}
