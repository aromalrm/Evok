"use client";

import { useSyncExternalStore } from "react";

/**
 * "Add Evok to your home screen" (D41). Evok is a web app only; installed, it opens full screen
 * with its own icon like a native app. On iPhone this is also what makes push notifications work.
 */

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  // Chrome and Edge fire this once, early; keep it so the button can show the install prompt later.
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

type Mode = "installed" | "prompt" | "ios" | "none";

function currentMode(): Mode {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return "installed";
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return ios ? "ios" : "none";
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useInstallMode(): Mode {
  return useSyncExternalStore(subscribe, currentMode, () => "none");
}

export function InstallApp() {
  const mode = useInstallMode();
  if (mode === "none" || mode === "installed") return null;

  const install = async () => {
    const e = deferred;
    if (!e) return;
    await e.prompt();
    await e.userChoice.catch(() => null);
    deferred = null;
    notify();
  };

  return (
    <section className="mt-5 flex items-center gap-4 rounded-3xl bg-ink p-4 text-paper dark:bg-zinc-800">
      <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cherry">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 12.5 3.5 3.5L18 8" />
        </svg>
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-bold">Add Evok to your home screen</p>
        {mode === "ios" ? (
          <p className="mt-0.5 text-zinc-400">
            Tap <ShareIcon /> Share, then <span className="font-medium text-paper">Add to Home Screen</span>. Needed for notifications on iPhone.
          </p>
        ) : (
          <p className="mt-0.5 text-zinc-400">Opens full screen, like an app.</p>
        )}
      </div>
      {mode === "prompt" && (
        <button onClick={() => void install()} className="btn-cherry shrink-0 px-4 py-2 text-sm">
          Install
        </button>
      )}
    </section>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className="-mt-0.5 inline h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Share icon">
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5v9h14v-9h-1" />
    </svg>
  );
}
