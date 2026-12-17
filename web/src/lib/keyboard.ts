"use client";

import { useEffect, useState } from "react";

/**
 * How many pixels the on-screen keyboard covers at the bottom of the layout viewport (M11).
 * iOS Safari overlays the keyboard instead of resizing the page, so bottom sheets with a text
 * field lift themselves by this much. Android Chrome resizes (viewport interactive-widget), so
 * this stays 0 there.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}
