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

/**
 * `soft` (D103, preview): a lighter cherry card with a hide button. `row`: the same tip as one
 * short line, shown in Notifications once the card is hidden.
 */
export function InstallApp({ variant = "dark", onHide }: { variant?: "dark" | "soft" | "row"; onHide?: () => void } = {}) {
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

  if (variant === "row")
    return (
      <div className="mt-3 flex items-center gap-3 border-t border-zinc-200/80 pt-3 text-sm dark:border-zinc-800">
        <p className="min-w-0 flex-1 text-zinc-600 dark:text-zinc-400">
          {mode === "ios" ? (
            <>
              Add Evok to your home screen: tap <ShareIcon /> Share, then Add to Home Screen.
            </>
          ) : (
            "Install Evok to open it full screen, like an app."
          )}
        </p>
        {mode === "prompt" && (
          <button onClick={() => void install()} className="btn-ghost shrink-0 px-3 py-1.5 text-xs">
            Install
          </button>
        )}
      </div>
    );

  if (variant === "soft")
    return (
      <section className="relative mt-5 flex items-center gap-3.5 rounded-3xl bg-cherry/[0.07] p-4 pr-10 ring-1 ring-cherry/15 dark:bg-cherry/[0.12] dark:ring-cherry/25">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cherry">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 12.5 3.5 3.5L18 8" />
          </svg>
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink dark:text-white">Add Evok to your home screen</p>
          {mode === "ios" ? (
            <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">
              Tap <ShareIcon /> Share, then <span className="font-medium text-ink dark:text-white">Add to Home Screen</span>. Needed for notifications on iPhone.
            </p>
          ) : (
            <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">Opens full screen, like an app.</p>
          )}
        </div>
        {mode === "prompt" && (
          <button onClick={() => void install()} className="btn-cherry shrink-0 px-4 py-2 text-sm">
            Install
          </button>
        )}
        {onHide && (
          <button onClick={onHide} aria-label="Hide this tip" className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full text-zinc-500 hover:bg-black/5 dark:hover:bg-white/10">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </section>
    );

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
