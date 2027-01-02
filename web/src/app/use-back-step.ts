"use client";
import { useEffect, useRef } from "react";

/**
 * D126: while `active`, the screen holds one step in the browser's history (`hash`), so the
 * phone's back gesture calls `onBack` instead of leaving the page under it. Closed any other way,
 * the step is taken back quietly. Same approach as New email (D124).
 */
const own = new Map<string, boolean>();

export function useBackStep(active: boolean, hash: string, onBack: () => void) {
  const ref = useRef(onBack);
  useEffect(() => {
    ref.current = onBack;
  });
  useEffect(() => {
    if (!active) return;
    let mine = window.location.hash !== hash;
    if (mine) window.history.pushState(null, "", hash);
    const onPop = () => {
      if (own.get(hash)) {
        own.set(hash, false);
        if (window.location.hash !== hash) {
          window.history.pushState(null, "", hash);
          mine = true;
        }
        return;
      }
      if (window.location.hash === hash) return;
      mine = false;
      ref.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (mine && window.location.hash === hash) {
        own.set(hash, true);
        const clear = () => {
          window.removeEventListener("popstate", clear);
          setTimeout(() => own.set(hash, false), 0);
        };
        window.addEventListener("popstate", clear);
        window.history.back();
      }
    };
  }, [active, hash]);
}
