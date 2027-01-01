"use client";

import { useEffect, useState } from "react";
import {
  cookieChoice,
  saveCookieChoice,
  type CookieChoice,
} from "@/lib/cookie-choice";

/**
 * D94: a first-visit cookie notice on the landing page. Accept or Reject is remembered on this
 * device; after either, a short confirmation shows and fades.
 */
export function CookieNotice() {
  const [state, setState] = useState<"hidden" | "ask" | CookieChoice>("hidden");

  useEffect(() => {
    if (cookieChoice()) return;
    const t = setTimeout(() => setState("ask"), 900); // let the hero land first
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (state !== "accepted" && state !== "rejected") return;
    const t = setTimeout(() => setState("hidden"), 2600);
    return () => clearTimeout(t);
  }, [state]);

  const choose = (c: CookieChoice) => {
    saveCookieChoice(c);
    setState(c);
  };

  if (state === "hidden") return null;

  if (state !== "ask")
    return (
      <div
        role="status"
        className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-50 flex justify-center px-4"
      >
        <div className="flex animate-rise items-center gap-2.5 rounded-full bg-ink px-4 py-2.5 text-sm text-paper shadow-float dark:bg-zinc-800">
          <span
            className={`grid h-5 w-5 place-items-center rounded-full text-[0.6875rem] font-bold ${state === "accepted" ? "bg-cherry text-white" : "bg-white/15 text-white"}`}
            aria-hidden
          >
            {state === "accepted" ? "✓" : "–"}
          </span>
          {state === "accepted"
            ? "Cookies accepted. Thanks!"
            : "Cookies rejected. Only the essentials stay."}
        </div>
      </div>
    );

  return (
    <div
      role="dialog"
      aria-label="Cookies"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-50 sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-[28rem]"
    >
      {/* D118: a slim bar on phones (one line and two small buttons), not half the first screen. */}
      <div className="animate-rise flex items-center gap-3 rounded-2xl border border-black/5 bg-white/95 py-2.5 pl-4 pr-2.5 shadow-[0_18px_44px_-18px_rgb(0_0_0/0.35)] backdrop-blur-xl sm:rounded-[1.4rem] sm:py-3 dark:border-white/10 dark:bg-zinc-900/95">
        <p className="min-w-0 flex-1 text-[0.8125rem] leading-snug text-zinc-600 dark:text-zinc-400">
          <span className="font-semibold text-ink dark:text-white">Only sign-in cookies.</span> No ads, no trackers.{" "}
          <a href="/privacy" className="font-medium text-cherry underline-offset-2 hover:underline">
            Privacy
          </a>
        </p>
        <button
          onClick={() => choose("rejected")}
          className="shrink-0 rounded-full px-3 py-2 text-[0.8125rem] font-semibold text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
        >
          Reject
        </button>
        <button
          onClick={() => choose("accepted")}
          className="shrink-0 rounded-full bg-ink px-4 py-2 text-[0.8125rem] font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-ink dark:hover:bg-zinc-200"
        >
          Accept
        </button>
      </div>
    </div>
  );
}
