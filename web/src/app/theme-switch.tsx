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
