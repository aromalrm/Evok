"use client";

/**
 * D124/D127: Evok's own "Discard?" question, over a screen with something typed. Discard is the
 * focused choice; Keep editing (or Esc, handled by the screen) goes back to the text.
 */
export function DiscardSheet({ what, onDiscard, onKeep }: { what: string; onDiscard: () => void; onKeep: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex items-end justify-center bg-ink/40 p-3 backdrop-blur-[2px] sm:items-center sm:rounded-[2rem]">
      <div role="alertdialog" aria-modal aria-labelledby="discard-title" className="pb-safe-3 w-full max-w-sm rounded-[1.75rem] bg-paper p-5 shadow-float dark:bg-zinc-900">
        <h3 id="discard-title" className="text-lg font-bold">Discard this {what}?</h3>
        <p className="mt-1 text-[0.9375rem] text-zinc-500">What you wrote won&apos;t be saved.</p>
        <div className="mt-5 flex flex-col gap-2">
          <button autoFocus onClick={onDiscard} className="btn-cherry w-full py-3 text-[0.9375rem]">
            Discard
          </button>
          <button onClick={onKeep} className="w-full rounded-full py-3 text-[0.9375rem] font-semibold text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800">
            Keep editing
          </button>
        </div>
      </div>
    </div>
  );
}

/** A back arrow for the top left of a full screen (New email, the AI reply). */
export function BackArrow({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label="Back"
      title="Back (Esc)"
      className="-ml-1 grid size-11 shrink-0 place-items-center rounded-full text-zinc-700 transition-colors hover:bg-zinc-200/70 active:scale-95 disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </button>
  );
}
