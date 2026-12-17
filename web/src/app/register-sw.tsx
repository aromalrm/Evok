"use client";

import { useEffect } from "react";

/**
 * Registers the service worker in production so Evok opens offline from the home screen (M11).
 * Development skips it so a stale cache never hides code changes.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const register = () => void navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
