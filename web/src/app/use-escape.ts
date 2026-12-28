"use client";
import { useEffect, useRef } from "react";

/**
 * Esc closes the pop-up on top (Reply, New email, Settings and the like), and only that one: an
 * email open underneath stays open. Pop-ups opened later sit on top of earlier ones. This listens
 * before Evok's other keyboard shortcuts, so they don't also act on the same Esc.
 */
const stack: { current: () => void }[] = [];

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || stack.length === 0 || e.isComposing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  stack[stack.length - 1].current();
}

export function useEscape(onEscape: () => void) {
  const ref = useRef(onEscape);
  useEffect(() => {
    ref.current = onEscape;
  });
  useEffect(() => {
    const entry = ref;
    if (stack.length === 0) window.addEventListener("keydown", onKey, true);
    stack.push(entry);
    return () => {
      const i = stack.lastIndexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      if (stack.length === 0) window.removeEventListener("keydown", onKey, true);
    };
  }, []);
}
