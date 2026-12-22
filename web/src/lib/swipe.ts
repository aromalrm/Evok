"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How far (px) a sideways drag must go to count as a swipe. */
export const SWIPE_DISTANCE = 110;

/** A short vibration when a swipe lands, where the phone supports it (Android Chrome). */
export function haptic() {
  try {
    navigator.vibrate?.(12);
  } catch {
    // Not supported: ignore.
  }
}

/** Points in the page's own coordinates, so a drag that starts inside an email frame counts too. */
export type SwipeInput = { down: (x: number, y: number) => void; move: (x: number, y: number) => boolean; up: () => void; cancel: () => void };

/**
 * Sideways swipe for a scrolling page (D64): mostly-vertical drags are left to the scroll,
 * mostly-sideways ones move the page and, past SWIPE_DISTANCE, call onRight or onLeft.
 */
export function useSwipe({ onRight, onLeft }: { onRight?: () => void; onLeft?: () => void }) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const live = useRef(false);
  const last = useRef(0);
  const handlers = useRef({ onRight, onLeft });
  useEffect(() => {
    handlers.current = { onRight, onLeft };
  }, [onRight, onLeft]);

  const input: SwipeInput = {
    down: useCallback((x: number, y: number) => {
      start.current = { x, y };
      live.current = false;
    }, []),
    /** True once this drag is a swipe (the caller can then stop scrolling or selecting). */
    move: useCallback((x: number, y: number) => {
      if (!start.current) return false;
      const d = x - start.current.x;
      const v = y - start.current.y;
      if (!live.current) {
        if (Math.abs(v) > 8 && Math.abs(v) > Math.abs(d)) {
          start.current = null;
          return false;
        }
        if (Math.abs(d) < 8) return false;
        live.current = true;
        setDragging(true);
      }
      last.current = d;
      setDx(d);
      return true;
    }, []),
    up: useCallback(() => {
      const was = live.current;
      start.current = null;
      live.current = false;
      setDragging(false);
      if (!was) return;
      const d = last.current;
      const { onRight, onLeft } = handlers.current;
      if (d > SWIPE_DISTANCE && onRight) {
        haptic();
        setDx(window.innerWidth);
        setTimeout(onRight, 160);
        return;
      }
      if (d < -SWIPE_DISTANCE && onLeft) {
        haptic();
        setDx(-window.innerWidth);
        setTimeout(onLeft, 160);
        return;
      }
      setDx(0);
    }, []),
    cancel: useCallback(() => {
      start.current = null;
      live.current = false;
      setDragging(false);
      setDx(0);
    }, []),
  };

  const style: React.CSSProperties = {
    transform: dx ? `translateX(${dx}px) rotate(${dx / 40}deg)` : undefined,
    transition: dragging ? "none" : "transform 200ms cubic-bezier(0.2,0.8,0.2,1)",
  };
  return { dx, input, style };
}
