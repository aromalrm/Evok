"use client";

import { useEffect, useState } from "react";
import {
  cookieChoice,
  saveCookieChoice,
  type CookieChoice,
} from "@/lib/cookie-choice";
import { Alien } from "./alien";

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
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-50 sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-[23rem]"
    >
      <div className="animate-rise rounded-[1.6rem] border border-black/5 bg-white p-5 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35)] dark:border-white/10 dark:bg-zinc-900">
        <div className="flex items-start gap-3.5">
          <Alien className="mt-0.5 h-9 w-9 shrink-0 text-cherry" />
          <div>
            <p className="font-semibold tracking-[-0.02em] text-ink dark:text-white">
              Cookies, the boring kind.
            </p>
            <p className="mt-1 text-[0.8438rem] leading-relaxed text-zinc-600 dark:text-zinc-400">
              Evok only uses cookies that keep you signed in. No ads, no
              trackers. See our{" "}
              <a
                href="/privacy"
                className="font-medium text-cherry underline-offset-2 hover:underline"
              >
                privacy policy
              </a>
              .
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => choose("rejected")}
            className="rounded-full bg-zinc-100 py-2.5 text-sm font-semibold text-ink transition hover:bg-zinc-200 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            Reject
          </button>
          <button
            onClick={() => choose("accepted")}
            className="rounded-full bg-cherry py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgb(210_4_45/0.7)] transition hover:bg-cherry-deep"
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
