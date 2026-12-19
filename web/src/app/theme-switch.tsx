"use client";

import { useEffect, useSyncExternalStore } from "react";
import { followSystem, readChoice, saveChoice, THEME_EVENT, type ThemeChoice } from "@/lib/theme";

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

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

/** System / Light / Dark segmented control. `compact` is the small version for the site footer. */
export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const choice = useThemeChoice();
  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className={`inline-flex rounded-full bg-zinc-100 p-1 dark:bg-zinc-800 ${compact ? "text-xs" : "w-full text-sm"}`}
    >
      {OPTIONS.map((o) => {
        const on = choice === o.value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={on}
            onClick={() => saveChoice(o.value)}
            className={`rounded-full font-semibold transition-colors ${compact ? "px-3 py-1.5" : "min-h-10 flex-1 px-3 py-2"} ${
              on ? "bg-white text-ink shadow-sm dark:bg-zinc-950 dark:text-white" : "text-zinc-500 hover:text-ink dark:hover:text-white"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One-tap light/dark button for page headers (landing, privacy, terms). It flips whatever is
 * showing now; "System" stays available in the footer and Settings. Both icons are rendered and
 * CSS picks one, so the server HTML matches whatever theme the head script chose.
 */
export function ThemeToggle() {
  const flip = () => saveChoice(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  return (
    <button
      type="button"
      onClick={flip}
      aria-label="Switch between light and dark mode"
      title="Light or dark"
      className="grid h-10 w-10 place-items-center rounded-full border border-zinc-200 text-zinc-700 transition-colors hover:border-ink hover:text-ink dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-white dark:hover:text-white"
    >
      {/* Moon in light mode (tap for dark), sun in dark mode (tap for light). */}
      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] dark:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
      <svg viewBox="0 0 24 24" className="hidden h-[18px] w-[18px] dark:block" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    </button>
  );
}
