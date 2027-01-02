"use client";
import { useEffect, useRef } from "react";

/**
 * D126/D127: while `active`, a screen holds one step in the browser's history (`hash`), so the
 * phone's back gesture calls `onBack` instead of leaving the page under it. `onBack` returning
 * false keeps the screen open (say, to ask about a draft first) and its step is put back. Closed
 * any other way, the screen's step is taken back quietly.
 *
 * Screens stack (To-do card → email → reply), so each step records its depth in the history
 * entry (`evokDepth`). A back gesture lands on an entry of some depth: exactly the screens above
 * it are "backed". Reading the hash instead (D124) broke with stacked screens: a lower screen took
 * a higher one's own step back as its own back gesture. All history writes go through one queue,
 * run after React's effects, so screens that close and open in the same commit (the quick reply
 * switching to the AI one) swap entries instead of racing an async `history.go`.
 */
type Step = {
  hash: string;
  /** new: wants an entry; held: owns the entry at `depth`; popped: backed, closing. */
  state: "new" | "held" | "popped";
  depth: number;
  onBack: { current: () => boolean | void };
};

const mounted = new Set<Step>();
/** Levels asked of `history.go` that the browser hasn't landed yet (it is async). */
let landing = 0;
let queued = false;
let listening = false;

const depthOf = (state: unknown): number => {
  const d = (state as { evokDepth?: unknown } | null)?.evokDepth;
  return typeof d === "number" ? d : 0;
};

function schedule() {
  if (queued) return;
  queued = true;
  setTimeout(flush, 0);
}

function flush() {
  queued = false;
  const fresh = [...mounted].filter((s) => s.state === "new");
  // A push while a traversal is in flight would be undone by it: the popstate reschedules us.
  if (landing > 0 && fresh.length) return;
  const current = depthOf(window.history.state) - landing;
  const keep = [...mounted].reduce((m, s) => (s.state === "held" ? Math.max(m, s.depth) : m), 0);
  const surplus = Math.max(0, current - keep);
  if (!fresh.length) {
    if (surplus) {
      landing += surplus;
      window.history.go(-surplus);
    }
    return;
  }
  let top = Math.max(current, keep);
  fresh.forEach((s, i) => {
    if (i === 0 && surplus > 0) {
      // A screen closed as this one opened: reuse its entry (no async back to race).
      s.depth = top;
      window.history.replaceState({ evokDepth: top }, "", s.hash);
    } else {
      s.depth = ++top;
      window.history.pushState({ evokDepth: top }, "", s.hash);
    }
    s.state = "held";
  });
}

function onPop(e: PopStateEvent) {
  landing = 0;
  const d = depthOf(e.state);
  const backed = [...mounted].filter((s) => s.state === "held" && s.depth > d).sort((a, b) => b.depth - a.depth);
  for (const s of backed) {
    s.state = "popped";
    if (s.onBack.current() === false) s.state = "new";
  }
  if ([...mounted].some((s) => s.state === "new")) schedule();
}

export function useBackStep(active: boolean, hash: string, onBack: () => boolean | void) {
  const ref = useRef(onBack);
  useEffect(() => {
    ref.current = onBack;
  });
  useEffect(() => {
    if (!active) return;
    if (!listening) {
      listening = true;
      window.addEventListener("popstate", onPop);
    }
    const step: Step = { hash, state: "new", depth: 0, onBack: ref };
    mounted.add(step);
    schedule();
    return () => {
      mounted.delete(step);
      if (step.state === "held") schedule();
    };
  }, [active, hash]);
}
