"use client";

import { CookieNotice } from "./cookie-notice";
import { useEffect, useRef, useState } from "react";
import { FooterWordmark } from "./footer-wordmark";
import { GoogleMark, Wordmark } from "./onboarding";
import { ThemeToggle } from "./theme-switch";

/*
 * The public homepage for signed-out visitors (PRD D48). Layout modelled on a soft, centred
 * product page: floating pill nav, big headline with a highlighted phrase, a phone showing the
 * product, feature panels with live-looking UI, promise cards, FAQ and a giant wordmark footer.
 * All words and mock-ups are Evok's own. Black, white and cherry, in light and dark mode.
 */

export const SIGN_IN = "/api/auth/google/start";

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#privacy", label: "Privacy" },
  { href: "#faq", label: "FAQ" },
];

/** Fades sections up as they scroll into view. Without JavaScript, or with reduced motion, everything just shows. */
export function useReveal() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (
      !el ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !("IntersectionObserver" in window)
    )
      return;
    el.dataset.anim = "";
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            (e.target as HTMLElement).dataset.shown = "";
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    el.querySelectorAll(".reveal").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);
  return root;
}

export function Landing({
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
        <HowItWorks />
        <Sorted />
        <PairPanels />
        <Promises />
        <Faq />
        <Closing />
      </main>
      <BigWordmark footer={footer} />
      <StickyStart />
    </div>
  );
}

/**
 * On phones, "Continue with Google" stays at the bottom of the screen once the hero's own button
 * has scrolled away, and steps aside again where the page's last button or the footer is in view.
 */
export function StickyStart() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const marks = [...document.querySelectorAll<HTMLElement>("[data-start]")];
    const end = document.querySelector<HTMLElement>("[data-start-end]");
    if (!marks.length || !end || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(() => {
      // Show only below the hero button (scrolled past it) and while no start button is on screen.
      const hero = marks[0].getBoundingClientRect();
      const anyVisible = marks.some((m) => {
        const r = m.getBoundingClientRect();
        return r.bottom > 0 && r.top < window.innerHeight;
      });
      // ...and not over the footer at the end of the page.
      setShow(
        hero.bottom < 0 &&
          !anyVisible &&
          end.getBoundingClientRect().top > window.innerHeight,
      );
    });
    [...marks, end].forEach((m) => io.observe(m));
    return () => io.disconnect();
  }, []);
  return (
    <div
      className={`pb-safe-6 pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pt-4 transition duration-300 sm:hidden ${
        show ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
      }`}
    >
      <a
        href={SIGN_IN}
        tabIndex={show ? 0 : -1}
        aria-hidden={!show}
        className={`btn-ink gap-3 px-6 py-3.5 text-base shadow-float ${show ? "pointer-events-auto" : ""}`}
      >
        <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
          <GoogleMark />
        </span>
        Continue with Google
      </a>
    </div>
  );
}

// --- top bar ---------------------------------------------------------------------------

export function TopBar() {
  const [open, setOpen] = useState(false);
  return (
    <header className="pt-safe sticky top-0 z-30 px-3 sm:px-6">
      <div className="relative mx-auto max-w-5xl">
        <nav
          aria-label="Main"
          className="mt-3 flex items-center justify-between gap-3 rounded-full border border-zinc-200/80 bg-white/80 py-2 pl-5 pr-2 shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/75"
        >
          <a href="#top" aria-label="Evok home" className="shrink-0">
            <Wordmark className="text-[1.45rem]" />
          </a>
          <ul className="hidden items-center gap-7 text-sm font-medium text-zinc-600 md:flex dark:text-zinc-400">
            {NAV.map((n) => (
              <li key={n.href}>
                <a
                  href={n.href}
                  className="hover:text-ink dark:hover:text-white"
                >
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2">
            <span className="hidden sm:block">
              <ThemeToggle />
            </span>
            <a
              href={SIGN_IN}
              className="hidden px-2 text-sm font-medium text-zinc-600 hover:text-ink sm:block dark:text-zinc-400 dark:hover:text-white"
            >
              Log in
            </a>
            <a href={SIGN_IN} className="btn-ink px-4 py-2">
              Get started
            </a>
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-controls="mobile-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              className="grid h-10 w-10 place-items-center rounded-full text-ink md:hidden dark:text-white"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                {open ? (
                  <path d="M6 6l12 12M18 6 6 18" />
                ) : (
                  <path d="M4 7h16M4 12h16M4 17h16" />
                )}
              </svg>
            </button>
          </div>
        </nav>
        {open && (
          <div
            id="mobile-menu"
            className="absolute inset-x-0 top-full mt-2 rounded-3xl border border-zinc-200/80 bg-white/95 p-3 shadow-float backdrop-blur-xl md:hidden dark:border-zinc-800 dark:bg-zinc-950/95"
          >
            {NAV.map((n) => (
              <a
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                className="block rounded-2xl px-4 py-3 text-base font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                {n.label}
              </a>
            ))}
            <div className="mt-1 flex items-center justify-between border-t border-zinc-200 px-4 pt-3 dark:border-zinc-800">
              <a href={SIGN_IN} className="text-base font-semibold">
                Log in
              </a>
              <ThemeToggle />
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

// --- hero --------------------------------------------------------------------------------

function Hero({ error, notice }: { error?: string; notice?: string }) {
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
        <a
          href={SIGN_IN}
          data-start
          className="btn-ink gap-3 px-6 py-3.5 text-base"
        >
          <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
            <GoogleMark />
          </span>
          Continue with Google
        </a>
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
      {/* The whole phone, showing Evok's inbox as it really looks. */}
      <div className="relative mx-auto mt-12 w-[78%] max-w-[330px] pb-16 sm:mt-16 sm:pb-24">
        <Phone>
          <PhoneStack />
        </Phone>
      </div>
    </section>
  );
}

/** The cherry pill behind a key phrase in a headline. */
export function Highlight({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative inline-block rounded-[0.35em] bg-gradient-to-b from-cherry-soft to-[#ffc9d4] px-[0.22em] pb-[0.06em] text-cherry shadow-[inset_0_-2px_0_rgb(210_4_45/0.15),0_10px_30px_-10px_rgb(210_4_45/0.45)] dark:from-cherry/30 dark:to-cherry/15 dark:text-[#ff4d6d]">
      {children}
    </span>
  );
}

/**
 * Soft cherry halo behind the hero, like light through frosted glass. Kept inside its page: the
 * big rings used to reach below a short page (the inbox), so it scrolled with nothing to show.
 */
export function Glow() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-0 overflow-hidden"
    >
      <div className="absolute left-1/2 top-[-260px] h-[620px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(210_4_45/0.10),transparent)] dark:bg-[radial-gradient(closest-side,rgb(210_4_45/0.22),transparent)]" />
      <div className="absolute left-1/2 top-[120px] h-[900px] w-[900px] -translate-x-1/2 rounded-full border border-zinc-200/70 dark:border-zinc-800/60" />
      <div className="absolute left-1/2 top-[220px] h-[1300px] w-[1300px] -translate-x-1/2 rounded-full border border-zinc-200/50 dark:border-zinc-800/40" />
    </div>
  );
}

/**
 * A drawn phone, whole: bezel, side buttons, island, status bar, home bar, and the screen it is
 * given. Decorative.
 */
export function Phone({
  children,
  tilt = false,
}: {
  children: React.ReactNode;
  tilt?: boolean;
}) {
  return (
    <div
      aria-hidden
      className={`relative mx-auto aspect-[9/19.2] w-full select-none ${tilt ? "rotate-[4deg]" : ""}`}
    >
      {/* side buttons */}
      <span className="absolute -left-[3px] top-[17%] h-[5%] w-[3px] rounded-l-sm bg-zinc-300 dark:bg-zinc-700" />
      <span className="absolute -left-[3px] top-[25%] h-[9%] w-[3px] rounded-l-sm bg-zinc-300 dark:bg-zinc-700" />
      <span className="absolute -left-[3px] top-[36%] h-[9%] w-[3px] rounded-l-sm bg-zinc-300 dark:bg-zinc-700" />
      <span className="absolute -right-[3px] top-[28%] h-[13%] w-[3px] rounded-r-sm bg-zinc-300 dark:bg-zinc-700" />
      <div className="absolute inset-0 rounded-[3.2rem] bg-gradient-to-b from-zinc-200 to-zinc-300 p-[3px] shadow-[0_50px_100px_-30px_rgb(10_10_11/0.45)] dark:from-zinc-700 dark:to-zinc-800 dark:shadow-[0_50px_100px_-30px_rgb(0_0_0/0.9)]">
        <div className="h-full rounded-[3.05rem] bg-ink p-[9px]">
          <div className="relative flex h-full flex-col overflow-hidden rounded-[2.5rem] bg-zinc-50 text-ink dark:bg-black dark:text-white">
            <div className="relative flex shrink-0 items-center justify-between px-7 pb-1 pt-3.5 text-[13px] font-semibold">
              <span>9:41</span>
              <span className="absolute left-1/2 top-2.5 h-[26px] w-[92px] -translate-x-1/2 rounded-full bg-ink" />
              <span className="flex items-center gap-1">
                <svg
                  viewBox="0 0 18 12"
                  className="h-3 w-4"
                  fill="currentColor"
                >
                  <rect x="0" y="8" width="3" height="4" rx="1" />
                  <rect x="5" y="5" width="3" height="7" rx="1" />
                  <rect x="10" y="2" width="3" height="10" rx="1" />
                  <rect x="15" y="0" width="3" height="12" rx="1" />
                </svg>
                <span className="inline-block h-3 w-6 rounded-[4px] border border-current p-[1.5px]">
                  <span className="block h-full w-4/5 rounded-[2px] bg-current" />
                </span>
              </span>
            </div>
            {children}
            <span className="absolute bottom-1.5 left-1/2 h-[5px] w-[34%] -translate-x-1/2 rounded-full bg-ink/80 dark:bg-white/80" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The emails in the drawn inbox, each in its sender's colour like the real cards (D69). The marks
 * are simple icons Evok draws itself, not the companies' logos: this is Evok's page, and no one
 * here endorses it.
 */
export type DemoCard = {
  from: string;
  subject: string;
  tag: string;
  summary: string;
  time: string;
  cover: string;
  mark: string;
  ink?: boolean;
  hot?: boolean;
};
const ICON = {
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0",
  note: "M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm10-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  chat: "M4 5h16v11H9l-5 4V5Z",
  play: "M8 5v14l11-7L8 5Z",
  plane: "M3 13l7-2 4-7 2 1-2 6 6-1 1 2-6 2 2 6-2 1-4-7-7 1-1-2Z",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4v-9Z",
  car: "M5 16h14M6 16l1.5-5h9L18 16M6 16v3M18 16v3M8 13.5h.01M16 13.5h.01",
  bowl: "M4 11h16a8 8 0 0 1-16 0ZM8 7c0-1.5 1-1.5 1-3M12 7c0-1.5 1-1.5 1-3M16 7c0-1.5 1-1.5 1-3",
  box: "M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8",
  case: "M4 8h16v11H4V8Zm5 0V5h6v3M4 13h16",
};
export const STACK: DemoCard[] = [
  {
    from: "Priya Natarajan",
    subject: "Contract redlines, need your yes by Thu",
    tag: "High priority",
    summary:
      "Legal flagged clause 4.2. She needs your approval before Thursday’s signing.",
    time: "9:12 AM",
    cover: "linear-gradient(160deg,#ef4870 0%,#c3123c 50%,#3a0712 100%)",
    mark: ICON.person,
    hot: true,
  },
  {
    from: "Spotify",
    subject: "Your 2026 Wrapped is here",
    tag: "FYI",
    summary: "Your top artist, your top song and 41,280 minutes of listening.",
    time: "9:05 AM",
    cover: "linear-gradient(160deg,#3be477 0%,#169c46 48%,#04210f 100%)",
    mark: ICON.note,
  },
  {
    from: "Snapchat",
    subject: "You have 3 new Snaps",
    tag: "Low priority",
    summary:
      "From Ana, Rohan and one more. They disappear after you view them.",
    time: "8:58 AM",
    cover: "linear-gradient(160deg,#fffc3a 0%,#ffe500 55%,#f2b705 100%)",
    mark: ICON.chat,
    ink: true,
  },
  {
    from: "Netflix",
    subject: "New this week: three shows you’ll like",
    tag: "Low priority",
    summary:
      "Picked from what you finished last month. Starts streaming Friday.",
    time: "8:51 AM",
    cover: "linear-gradient(160deg,#3a3a3d 0%,#141414 45%,#5c0309 100%)",
    mark: ICON.play,
  },
  {
    from: "Flight desk",
    subject: "Gate change: now B14",
    tag: "FYI",
    summary: "Thursday’s flight now leaves at 7:45 PM from B14.",
    time: "8:40 AM",
    cover: "linear-gradient(160deg,#5b93ff 0%,#1f56c8 50%,#0a1838 100%)",
    mark: ICON.plane,
  },
  {
    from: "Airbnb",
    subject: "Your stay in Goa is confirmed",
    tag: "FYI",
    summary: "Check in Friday after 2 PM. Your host shared the door code.",
    time: "8:22 AM",
    cover: "linear-gradient(160deg,#ff8a8d 0%,#ff385c 50%,#6e0f22 100%)",
    mark: ICON.home,
  },
  {
    from: "Uber",
    subject: "Your Thursday trip receipt",
    tag: "Low priority",
    summary: "₹412 for 9.8 km. Rate your driver, or skip it.",
    time: "8:10 AM",
    cover: "linear-gradient(160deg,#4a4a4f 0%,#111113 55%,#000000 100%)",
    mark: ICON.car,
  },
  {
    from: "Swiggy",
    subject: "Your order is on the way",
    tag: "FYI",
    summary: "Arriving in 12 minutes. Your rider is two streets away.",
    time: "7:58 AM",
    cover: "linear-gradient(160deg,#ffae5c 0%,#fc8019 50%,#5a2200 100%)",
    mark: ICON.bowl,
  },
  {
    from: "Amazon",
    subject: "Your package arrives today",
    tag: "FYI",
    summary: "Out for delivery. Someone needs to sign for it.",
    time: "7:31 AM",
    cover: "linear-gradient(160deg,#37475a 0%,#232f3e 50%,#ff9900 140%)",
    mark: ICON.box,
  },
  {
    from: "LinkedIn",
    subject: "5 people viewed your profile",
    tag: "Low priority",
    summary: "A weekly round-up. One tap clears these with the other low ones.",
    time: "7:05 AM",
    cover: "linear-gradient(160deg,#3d8fe6 0%,#0a66c2 50%,#04213f 100%)",
    mark: ICON.case,
  },
];

const TABS = [
  {
    label: "Inbox",
    d: "M4 13h4l1.5 2.5h5L16 13h4M4 13l2-7h12l2 7v5H4v-5Z",
    on: true,
  },
  { label: "To-do", d: "M12 8v4l2.5 2.5M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z" },
  { label: "Mail", d: "M5 8h14M6 12h12M7 16h10" },
  { label: "Search", d: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14ZM20 20l-4-4" },
  { label: "New", d: "M4 20h4L19 9l-4-4L4 16v4Z" },
];

/** How long each card rests before it is swiped, and how long the swipe takes (ms). */
const DEMO_REST = 2200;
const DEMO_SWIPE = 520;

/**
 * The phone screen: Evok's inbox as it really looks. The cards take turns: each rests, then swipes
 * right (done) or left (later) with a stamp, and the next one comes forward. With reduced motion
 * set, the first card just stays.
 */
export function PhoneStack({
  start = 0,
  onState,
  dim = false,
}: {
  start?: number;
  onState?: (s: { top: number; leaving: boolean }) => void;
  dim?: boolean;
}) {
  const [top, setTop] = useState(start);
  const [leaving, setLeaving] = useState(false);
  // The landing preview (D98) follows the stack to show what each swipe does.
  useEffect(() => onState?.({ top, leaving }), [onState, top, leaving]);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let t: ReturnType<typeof setTimeout>;
    const rest = () => (t = setTimeout(swipe, DEMO_REST));
    const swipe = () => {
      setLeaving(true);
      t = setTimeout(() => {
        setLeaving(false);
        setTop((n) => n + 1);
        rest();
      }, DEMO_SWIPE);
    };
    rest();
    return () => clearTimeout(t);
  }, []);
  // Done to the right, later to the left, in turn.
  const side = top % 2 === 0 ? 1 : -1;
  const left = STACK.length - (top % STACK.length);
  const shown = [0, 1, 2].map((d) => ({
    d,
    card: STACK[(top + d) % STACK.length],
    key: top + d,
  }));
  return (
    <div className="flex min-h-0 flex-1 flex-col text-left">
      <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-2">
        <Wordmark className="text-xl" />
        <span className="flex items-center gap-1.5">
          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tabular-nums ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
            {left} to go
          </span>
          <span className="grid h-7 w-7 place-items-center rounded-full bg-cherry text-[11px] font-bold text-white">
            A
          </span>
        </span>
      </div>
      <div className="relative mx-2.5 min-h-0 flex-1">
        {shown
          .slice()
          .reverse()
          .map(({ d, card: c, key }) => {
            const going = d === 0 && leaving;
            const transform = going
              ? `translateX(${side * 135}%) rotate(${side * 10}deg)`
              : d
                ? `translateY(${d * 10}px) scale(${1 - d * 0.045})`
                : "none";
            return (
              <div
                key={key}
                className={`absolute inset-0 flex flex-col overflow-hidden rounded-[1.6rem] p-3.5 shadow-card ${c.ink ? "text-ink" : "text-white"}`}
                style={{
                  backgroundImage: c.cover,
                  transform,
                  zIndex: 10 - d,
                  transition: `transform ${going ? DEMO_SWIPE : 420}ms cubic-bezier(${going ? "0.5,0,0.75,0.2" : "0.2,0.9,0.3,1"})`,
                }}
              >
                {/* D98: on phones the preview shows each sender's colour dimmed, same hue. */}
                {dim && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-black/25 sm:hidden"
                  />
                )}
                {/* The sender's mark, large and faint, behind the card's top half. */}
                <svg
                  viewBox="0 0 24 24"
                  className={`pointer-events-none absolute -right-[18%] -top-[6%] w-[78%] ${c.ink ? "text-ink/[0.07]" : "text-white/[0.09]"}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={c.mark} />
                </svg>
                <span
                  className={`relative h-[3px] rounded-full ${c.ink ? "bg-ink/70" : "bg-white/80"}`}
                />
                <div className="relative mt-2.5 flex items-center justify-between text-[10px] font-semibold">
                  <span className="rounded-full bg-white px-2 py-0.5 font-extrabold text-cherry">
                    NEW
                  </span>
                  <span className={c.ink ? "text-ink/70" : "text-white/85"}>
                    {c.time}
                  </span>
                </div>
                <span className="relative mx-auto mt-[11%] grid aspect-square w-[34%] place-items-center rounded-full bg-white text-zinc-800 shadow-[0_14px_34px_-8px_rgb(0_0_0/0.4)] ring-4 ring-white/30">
                  <svg
                    viewBox="0 0 24 24"
                    className="w-[46%]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={c.mark} />
                  </svg>
                </span>
                <div className="relative mt-auto">
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ${
                      c.hot
                        ? "bg-white text-cherry"
                        : c.ink
                          ? "border border-ink/30"
                          : "border border-white/40"
                    }`}
                  >
                    {c.tag}
                  </span>
                  <p className="mt-1.5 text-[22px] font-bold leading-tight tracking-tight">
                    {c.from}
                  </p>
                  <p className="mt-0.5 text-[13px] font-semibold leading-snug">
                    {c.subject}
                  </p>
                  <div className="mt-1 flex items-end justify-between gap-2">
                    <p
                      className={`text-[11px] leading-snug ${c.ink ? "text-ink/75" : "text-white/80"}`}
                    >
                      {c.summary}
                    </p>
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-ink">
                      <svg
                        viewBox="0 0 24 24"
                        className="h-4 w-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      >
                        <path d="M7 17 17 7M9 7h8v8" />
                      </svg>
                    </span>
                  </div>
                </div>
                {/* The stamp: what this swipe did. */}
                {d === 0 && (
                  <span
                    className={`absolute top-[30%] rounded-xl border-[3px] px-3 py-1 text-xl font-black tracking-wider transition-opacity duration-200 ${
                      side === 1
                        ? "left-5 -rotate-12 border-emerald-400 text-emerald-400"
                        : "right-5 rotate-12 border-sky-400 text-sky-400"
                    } ${leaving ? "opacity-100" : "opacity-0"}`}
                    style={{ backgroundColor: "rgb(0 0 0 / 0.25)" }}
                  >
                    {side === 1 ? "DONE" : "LATER"}
                  </span>
                )}
              </div>
            );
          })}
      </div>
      <nav className="mx-2.5 mb-5 mt-2.5 flex shrink-0 justify-between rounded-[1.4rem] bg-white/90 p-1 shadow-[0_8px_24px_-12px_rgb(0_0_0/0.25)] ring-1 ring-zinc-200/80 dark:bg-zinc-900/90 dark:ring-zinc-800">
        {TABS.map((t) => (
          <span
            key={t.label}
            className={`flex flex-1 flex-col items-center gap-0.5 rounded-[1.1rem] py-1.5 text-[9px] font-semibold ${t.on ? "bg-zinc-100 text-ink dark:bg-zinc-800 dark:text-white" : "text-zinc-500"}`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={t.d} />
            </svg>
            {t.label}
          </span>
        ))}
      </nav>
    </div>
  );
}

// --- how it works --------------------------------------------------------------------------

const STEPS = [
  {
    title: "Connect Gmail",
    body: "Sign in with Google. Evok imports your last week in seconds, then the rest of the month quietly.",
    icon: <path d="M4 7l8 6 8-6M4 7v10h16V7M4 7h16" />,
  },
  {
    title: "Swipe",
    body: "Right is done, left is to-do. Every swipe has undo.",
    icon: <path d="M5 12h14M13 6l6 6-6 6" />,
  },
  {
    title: "Reply by voice",
    body: "Say your points. Evok drafts it in your tone.",
    icon: (
      <path d="M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3ZM6 11a6 6 0 0 0 12 0M12 17v3" />
    ),
  },
  {
    title: "Ask your inbox",
    body: "“When is my flight?” Answers cite the email.",
    icon: <path d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14ZM20 20l-4-4" />,
  },
];

function HowItWorks() {
  return (
    <section
      id="how"
      className="scroll-mt-24 px-6 pb-8 pt-28 text-center sm:pt-36"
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
      <ol className="reveal mx-auto mt-12 grid max-w-5xl gap-3 text-left sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s) => (
          <li
            key={s.title}
            className="rounded-[1.75rem] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-ink text-white dark:bg-white dark:text-ink">
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {s.icon}
              </svg>
            </span>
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

// --- "already sorted" panel ------------------------------------------------------------------

const COLUMNS = [
  {
    title: "Needs you",
    sub: "Score 70+",
    cards: [
      { tag: "Action", time: "Due Thu", text: "Approve the contract redlines" },
      { tag: "Reply", time: "2h ago", text: "Can you do Friday at 4 instead?" },
    ],
  },
  {
    title: "To-do",
    sub: "Back when you say",
    cards: [
      {
        tag: "To-do",
        time: "Mon 9:00",
        text: "Q1 planning doc, read before standup",
      },
      { tag: "To-do", time: "Tonight", text: "Landlord: renewal terms" },
    ],
  },
  {
    title: "Low priority",
    sub: "Cleared in one tap",
    cards: [
      { tag: "Promo", time: "", text: "12 things we shipped this week" },
      { tag: "Promo", time: "", text: "Last chance: 30% off" },
    ],
  },
];

export function Sorted() {
  return (
    <section className="px-4 py-16 sm:px-6">
      <div className="reveal mx-auto grid max-w-6xl items-center gap-10 overflow-hidden rounded-[2.25rem] border border-zinc-200/80 bg-white p-7 sm:p-12 lg:grid-cols-[0.8fr_1.2fr] dark:border-zinc-800 dark:bg-zinc-950">
        <div>
          <h2 className="text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
            Your inbox,
            <br />
            already sorted.
          </h2>
          <p className="mt-5 max-w-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Every thread gets a score, a category and a one-line summary before
            you open it. To-do keeps what can wait in one list. Newsletters wait
            at the end.
          </p>
        </div>
        <div aria-hidden className="relative pb-6">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {COLUMNS.map((col, ci) => (
              <div
                key={col.title}
                className={`min-w-0 rounded-2xl border border-zinc-200 bg-zinc-50 p-2 sm:rounded-3xl sm:p-3 dark:border-zinc-800 dark:bg-zinc-900 ${ci === 2 ? "opacity-60" : ""}`}
              >
                <p className="text-sm font-semibold leading-tight tracking-tight sm:text-lg">
                  {col.title}
                </p>
                <p className="mt-0.5 text-[10px] leading-tight text-zinc-500 sm:text-[11px]">
                  {col.sub}
                </p>
                <div className="mt-3 space-y-2">
                  {col.cards.map((c) => (
                    <div
                      key={c.text}
                      className="rounded-xl bg-white p-2 shadow-sm sm:rounded-2xl sm:p-2.5 ring-1 ring-zinc-200/70 dark:bg-zinc-950 dark:ring-zinc-800"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${c.tag === "Action" ? "bg-cherry text-white" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}
                        >
                          {c.tag}
                        </span>
                        {c.time && (
                          <span className="text-[10px] text-zinc-400">
                            {c.time}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 break-words text-[11px] font-medium leading-snug sm:text-[12px]">
                        {c.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="absolute -bottom-5 left-0 flex max-w-[260px] items-start gap-2.5 rounded-2xl bg-white p-3 text-left shadow-float ring-1 ring-zinc-200/70 sm:-left-10 dark:bg-zinc-900 dark:ring-zinc-800">
            <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-white dark:bg-white dark:text-ink">
              e
            </span>
            <p className="text-[12px] leading-snug">
              <span className="font-bold">Evok</span>
              <br />
              moved &ldquo;Approve the contract&rdquo; to the top. It&apos;s due
              Thursday.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

// --- two panels: summaries and replies ----------------------------------------------------

const PINGS = [
  {
    time: "7:42 AM",
    text: "3 emails need you today. Priya’s contract is due Thursday.",
  },
  { time: "12:04 PM", text: "Your flight moved to gate B14, 7:45 PM." },
  {
    time: "6:48 PM",
    text: "Cleared 14 newsletters. 2 left that look personal.",
  },
];

export function PairPanels() {
  return (
    <section className="px-4 pb-16 sm:px-6">
      <div className="mx-auto grid max-w-6xl gap-4 lg:grid-cols-2">
        <article className="reveal flex flex-col overflow-hidden rounded-[2.25rem] border border-zinc-200/80 bg-white p-7 sm:p-10 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-4xl font-semibold leading-[1.05] tracking-[-0.04em]">
            Read before
            <br />
            you open it.
          </h2>
          <p className="mt-4 max-w-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            A one-line summary on every card, and a nudge on your phone only
            when something really needs you.
          </p>
          <div aria-hidden className="mt-8 space-y-3">
            {PINGS.map((p, i) => (
              <div
                key={p.time}
                className="flex max-w-[360px] items-start gap-3 rounded-2xl bg-white p-3 shadow-card ring-1 ring-zinc-200/70 dark:bg-zinc-900 dark:ring-zinc-800"
                style={{ marginLeft: `${i * 6}%` }}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ink text-xs font-bold text-white dark:bg-white dark:text-ink">
                  e
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex justify-between text-[12px] font-bold">
                    Evok{" "}
                    <span className="font-normal text-zinc-400">{p.time}</span>
                  </p>
                  <p className="text-[13px] leading-snug text-zinc-600 dark:text-zinc-300">
                    {p.text}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div
            aria-hidden
            className="mt-6 flex items-center justify-between rounded-full border border-zinc-200 bg-zinc-50 py-2 pl-5 pr-2 text-sm text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900"
          >
            Ask your inbox…
            <span className="grid h-8 w-8 place-items-center rounded-full bg-cherry text-white">
              ↑
            </span>
          </div>
        </article>

        <article className="reveal flex flex-col overflow-hidden rounded-[2.25rem] border border-zinc-200/80 bg-white p-7 sm:p-10 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-4xl font-semibold leading-[1.05] tracking-[-0.04em]">
            Replies in
            <br />
            your voice.
          </h2>
          <p className="mt-4 max-w-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Hold the mic and say your points. Evok writes the reply in your
            tone. You edit, then you send. Nothing goes out without your tap.
          </p>
          <div aria-hidden className="mt-8 space-y-3">
            <div className="ml-auto max-w-[300px] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[13px] text-white dark:bg-white dark:text-ink">
              <span className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-cherry">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-cherry" />{" "}
                0:06
              </span>
              yes to thursday, ask them to send the final pdf, thanks
            </div>
            <div className="max-w-[360px] rounded-2xl bg-white p-4 shadow-card ring-1 ring-zinc-200/70 dark:bg-zinc-900 dark:ring-zinc-800">
              <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">
                Draft · Re: Contract redlines
              </p>
              <p className="mt-2 text-[13px] leading-relaxed">
                Hi Priya,
                <br />
                Thursday works for me. Could you send over the final PDF once
                legal signs off?
                <br />
                Thanks!
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <span className="rounded-full border border-zinc-200 px-3 py-1.5 text-[12px] font-semibold dark:border-zinc-700">
                  Edit
                </span>
                <span className="rounded-full bg-cherry px-3 py-1.5 text-[12px] font-bold text-white">
                  Send
                </span>
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}

// --- promises (in place of testimonials) ---------------------------------------------------

export const PROMISES = [
  [
    "Never trains AI",
    "Your email is not used to train AI models, ours or anyone else's.",
  ],
  [
    "Encrypted at rest",
    "Email bodies, summaries, drafts and your Google token are encrypted.",
  ],
  [
    "Nothing sends without you",
    "Every action has undo. Replies go out only when you tap Send.",
  ],
  [
    "Never sold, never ads",
    "No advertising, no data brokers, no selling your information.",
  ],
  [
    "Gmail stays the source",
    "Done archives, To-do snoozes. Everything is still in Gmail. Evok never deletes mail.",
  ],
  [
    "Delete in one step",
    "Delete your account in Settings to erase your data and revoke Google access.",
  ],
];

function Promises() {
  return (
    <section id="privacy" className="scroll-mt-24 px-6 py-20 text-center">
      <p className="reveal text-sm font-medium text-zinc-500">Your data</p>
      <h2 className="reveal mx-auto mt-3 max-w-2xl text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
        Here&apos;s what we promise.
      </h2>
      <ul className="reveal mx-auto mt-12 grid max-w-5xl gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
        {PROMISES.map(([t, d]) => (
          <li
            key={t}
            className="rounded-[1.75rem] border border-zinc-200/80 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <span
              aria-hidden
              className="grid h-8 w-8 place-items-center rounded-full bg-cherry-soft text-cherry dark:bg-cherry/20 dark:text-[#ff4d6d]"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M5 12l5 5 9-10" />
              </svg>
            </span>
            <p className="mt-4 font-bold">{t}</p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
              {d}
            </p>
          </li>
        ))}
      </ul>
      <a
        href="/privacy"
        className="reveal mt-8 inline-block font-semibold underline decoration-cherry decoration-2 underline-offset-4"
      >
        Read the privacy policy
      </a>
    </section>
  );
}

// --- FAQ -----------------------------------------------------------------------------------------

const FAQS = [
  [
    "What does Evok read?",
    "Your Gmail inbox from the last 30 days, then new mail as it arrives, so it can rank, summarise and search it. It asks Google only for what those features need.",
  ],
  [
    "Does Evok train AI on my email?",
    "No. Your email is never used to train AI models. The AI services Evok uses process it only to give you summaries, drafts and answers.",
  ],
  [
    "What does it cost?",
    "Nothing while Evok is in beta. There is a fair daily limit on AI use per person to keep it free.",
  ],
  [
    "Is it Gmail only?",
    "Yes, for now. You can connect up to three Gmail accounts and see them in one stack.",
  ],
  [
    "Will it send or delete anything on its own?",
    "No. Replies go out only when you tap Send, every swipe has undo, and Evok never deletes mail. Done archives in Gmail, To-do snoozes.",
  ],
  [
    "Does it work on my phone?",
    "Yes. Open Evok in your phone's browser and add it to your home screen. It opens full screen like an app, with notifications.",
  ],
  [
    "How do I delete my data?",
    "Settings › Delete account. Evok erases everything it stored about you and revokes its access to your Google account.",
  ],
];

export function Faq() {
  return (
    <section id="faq" className="scroll-mt-24 px-6 pb-20">
      <div className="mx-auto max-w-3xl">
        <h2 className="reveal text-center text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
          Questions, answered.
        </h2>
        <div className="reveal mt-10 divide-y divide-zinc-200 rounded-[2rem] border border-zinc-200/80 bg-white px-6 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-950">
          {FAQS.map(([q, a]) => (
            <details key={q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {q}
                <span
                  aria-hidden
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-zinc-100 text-lg transition-transform group-open:rotate-45 dark:bg-zinc-900"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 pr-12 leading-relaxed text-zinc-600 dark:text-zinc-400">
                {a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// --- closing -------------------------------------------------------------------------------------

function Closing() {
  return (
    <section className="px-4 pb-24 sm:px-6">
      <div className="reveal mx-auto grid max-w-5xl items-center gap-10 overflow-hidden rounded-[2.25rem] border border-zinc-200/80 bg-white px-7 pt-10 sm:px-12 lg:grid-cols-2 lg:pt-0 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="text-center lg:py-16 lg:text-left">
          <h2 className="text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
            You decide.
            <br />
            Evok does
            <br />
            the sorting.
          </h2>
          <p className="mx-auto mt-5 max-w-sm leading-relaxed text-zinc-600 lg:mx-0 dark:text-zinc-400">
            Your first ranked stack is ready a minute after you sign in.
          </p>
          <a
            href={SIGN_IN}
            data-start
            className="btn-ink mt-7 gap-3 px-6 py-3.5 text-base"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-white">
              <GoogleMark />
            </span>
            Continue with Google
          </a>
        </div>
        <div className="mx-auto -mb-24 w-full max-w-[300px] lg:-mb-32 lg:mt-12">
          <Phone tilt>
            <PhoneStack start={5} />
          </Phone>
        </div>
      </div>
    </section>
  );
}

// --- giant wordmark footer ------------------------------------------------------------------

function BigWordmark({ footer }: { footer?: React.ReactNode }) {
  return (
    <div className="overflow-hidden bg-zinc-50 dark:bg-black">
      {/* D90: the alien beams the letters up as the cursor passes over them. */}
      <FooterWordmark />
      <div data-start-end className="mt-10">
        {footer}
      </div>
    </div>
  );
}
