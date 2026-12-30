"use client";

import { useSyncExternalStore } from "react";

/*
 * Design previews (D99, D100): a redesign can ship switched off, for the developer to try before
 * it replaces the current look. Opening the app with `?<name>=next` turns it on for this tab;
 * `?<name>=old` turns it off again. Nothing is sent anywhere; the choice lives in sessionStorage.
 */

const PREFIX = "evok:preview:";
const subscribe = () => () => {};

export function previewOn(name: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const asked = new URLSearchParams(window.location.search).get(name);
    if (asked === "next") sessionStorage.setItem(PREFIX + name, "1");
    else if (asked === "old") sessionStorage.removeItem(PREFIX + name);
    return sessionStorage.getItem(PREFIX + name) === "1";
  } catch {
    return false;
  }
}

/** Whether the named design preview is on. Off on the server and in the first paint. */
export function usePreview(name: string): boolean {
  return useSyncExternalStore(subscribe, () => previewOn(name), () => false);
}
