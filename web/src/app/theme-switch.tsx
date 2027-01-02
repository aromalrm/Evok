"use client";

import { useEffect, useSyncExternalStore } from "react";
import { followSystem, readChoice, saveChoice, THEME_EVENT, type ThemeChoice } from "@/lib/theme";

const subscribe = (onChange: () => void) => {
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

/** The current choice; "system" on the server, so the first render matches the HTML. */
export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, readChoice, () => "system");
}

/** Mounted once in the root layout: follows the device setting live while the choice is "system". */
export function ThemeSync() {
  useEffect(() => followSystem(), []);
  return null;
}

/**
 * D115: Settings' appearance control, built from the same sleepy toggle as the page headers, so
 * Evok has one theme control. "Match my device" follows the phone or computer; tapping the
 * toggle picks light or dark for this device and turns matching off.
 */
export function AppearanceControl() {
  const choice = useThemeChoice();
  return (
    <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
      <div className="flex items-center justify-between gap-4 pb-3">
        <span className="text-sm font-medium">Dark mode</span>
        <ThemeToggle />
      </div>
      <label className="flex items-center justify-between gap-4 pt-3 text-sm">
        <span>
          <span className="block font-medium">Match my device</span>
          <span className="block text-xs text-zinc-500">Switches with your phone or computer.</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Match my device"
          checked={choice === "system"}
          onChange={(e) => saveChoice(e.target.checked ? "system" : isDark() ? "dark" : "light")}
          className="switch"
        />
      </label>
    </div>
  );
}

const isDark = () => document.documentElement.dataset.theme === "dark";

/** D129: whether the page is in dark mode now, following the switch (false on the server). */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, isDark, () => false);
}

/**
 * D110: one-tap light/dark switch for page headers (landing, privacy, terms). A little face rides
 * the knob: eyes open in light mode; in dark mode it slides over a cherry track and falls asleep.
 * Every look comes from `dark:` CSS, so the server HTML matches whatever theme the head script
 * chose; only aria-checked waits for the browser. D115: Settings uses it too (AppearanceControl).
 */
export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title="Light or dark"
      onClick={() => saveChoice(isDark() ? "light" : "dark")}
      className="group relative h-9 w-[3.75rem] shrink-0 rounded-full bg-zinc-200 shadow-[inset_0_2px_4px_rgb(10_10_11/0.12)] outline-none transition-colors duration-500 focus-visible:ring-2 focus-visible:ring-cherry focus-visible:ring-offset-2 dark:bg-cherry dark:shadow-[inset_0_2px_5px_rgb(0_0_0/0.35)] dark:focus-visible:ring-offset-zinc-950"
    >
      <span
        aria-hidden
        className="absolute left-[3px] top-[3px] grid h-[1.875rem] w-[1.875rem] place-items-center rounded-full bg-white shadow-[0_2px_5px_rgb(10_10_11/0.25),inset_0_-2px_0_rgb(10_10_11/0.06)] transition-[transform,background-color,box-shadow] duration-500 ease-[cubic-bezier(0.34,1.45,0.5,1)] group-active:scale-95 motion-reduce:transition-none dark:translate-x-6 dark:bg-[#f1eff4] dark:shadow-[-3px_0_0_rgb(255_180_195/0.55),0_2px_6px_rgb(0_0_0/0.4)]"
      >
        <svg viewBox="0 0 24 24" className="h-[1.5rem] w-[1.5rem] text-ink">
          {/* Awake: two upright eyes that blink shut when the switch goes dark. */}
          <g className="origin-center transition-transform duration-300 dark:scale-y-0">
            <rect x="6.6" y="7.5" width="3.6" height="8.5" rx="1.8" fill="currentColor" />
            <rect x="13.8" y="7.5" width="3.6" height="8.5" rx="1.8" fill="currentColor" />
          </g>
          {/* Asleep: closed, curved eyes. */}
          <g className="opacity-0 transition-opacity delay-150 duration-300 dark:opacity-100" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M6 12.2q2.4 2.6 4.8 0" />
            <path d="M13.2 12.2q2.4 2.6 4.8 0" />
          </g>
        </svg>
      </span>
    </button>
  );
}
