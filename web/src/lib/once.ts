"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/**
 * D99: a tip shown until it's dismissed once on this device (localStorage `key`). Returns whether
 * to show it and a function that dismisses it for good. Hidden on the server and in the first paint.
 */
export function useOnce(key: string): [boolean, () => void] {
  const seen = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) === "1";
      } catch {
        return true;
      }
    },
    () => true,
  );
  const dismiss = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      // Private mode: the tip just shows again next time.
    }
    listeners.forEach((fn) => fn());
  };
  return [!seen, dismiss];
}
