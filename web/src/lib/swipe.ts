"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

/** How far (px) a sideways drag must go to count as a swipe. */
export const SWIPE_DISTANCE = 110;
/** A shorter drag still counts when it is this fast (px per ms) at release. */
export const FLICK_SPEED = 0.5;
export const FLICK_DISTANCE = 40;
/** Speed is measured over this last stretch of the drag (ms); older movement doesn't count. */
const FLICK_WINDOW_MS = 80;

/** A short vibration when a swipe lands, where the phone supports it (Android Chrome). */
export function haptic() {
  try {
    navigator.vibrate?.(12);
  } catch {
    // Not supported: ignore.
  }
}

/**
 * Tracks one drag's speed so a release can tell a flick from a slow or held finger. The speed is
 * taken over the last FLICK_WINDOW_MS, not between two events, so one jumpy sample can't fake it.
 */
export function flickTracker() {
  let samples: { x: number; t: number }[] = [];
  return {
    start(x: number, t: number) {
      samples = [{ x, t }];
    },
    move(x: number, t: number) {
      samples.push({ x, t });
      while (samples.length > 2 && t - samples[1].t > FLICK_WINDOW_MS) samples.shift();
    },
    /** Signed speed (px/ms) over the window that ends at release; 0 if the finger rested. */
    speed(t: number) {
      const b = samples[samples.length - 1];
      if (!b || t - b.t > FLICK_WINDOW_MS) return 0;
      // From the oldest sample in the window, or the one just before it when events came slowly.
      const i = samples.findIndex((p) => t - p.t <= FLICK_WINDOW_MS);
      const a = samples[Math.max(0, i - (i > 0 && samples.length - i < 2 ? 1 : 0))];
      if (!a || a === b) return 0;
      const dt = b.t - a.t;
      return dt >= 16 ? (b.x - a.x) / dt : 0;
    },
  };
}

/** Which way a drag ended: 1 right, -1 left, 0 neither. */
export function swipeDirection(dx: number, speed: number): 1 | -1 | 0 {
  if (dx > SWIPE_DISTANCE || (dx > FLICK_DISTANCE && speed > FLICK_SPEED)) return 1;
  if (dx < -SWIPE_DISTANCE || (dx < -FLICK_DISTANCE && speed < -FLICK_SPEED)) return -1;
  return 0;
}

/** One pointer sample, in the page's CSS pixels. `offset`: where an email frame sits in the page. */
export type SwipePoint = { id: number; x: number; y: number; t: number; touch: boolean };
export type SwipeInput = { down: (p: SwipePoint) => void; move: (p: SwipePoint) => boolean; up: (p: SwipePoint) => void; cancel: () => void };

// Times come from the page's own clock: an email frame's events have a clock of their own.
export const swipePoint = (e: PointerEvent | React.PointerEvent, offset = { left: 0, top: 0 }): SwipePoint => ({
  id: e.pointerId,
  x: e.clientX + offset.left,
  y: e.clientY + offset.top,
  t: performance.now(),
  touch: e.pointerType !== "mouse",
});

/** Pinch-zoomed in: sideways drags pan the page, so they must not swipe. */
export const zoomedIn = () => typeof window !== "undefined" && (window.visualViewport?.scale ?? 1) > 1.01;

function onZoom(cb: () => void) {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  vv?.addEventListener("resize", cb);
  return () => vv?.removeEventListener("resize", cb);
}
/** True while the page is pinch-zoomed in, so it can pan sideways instead of swiping. */
export function usePageZoomed() {
  return useSyncExternalStore(onZoom, zoomedIn, () => false);
}

/** A pointer that went quiet this long ago (its "up" was lost) no longer counts as down. */
const STALE_POINTER_MS = 1200;

/** An action that may decline (it returns false), so the swiped page can come back. */
export type SwipeAction = () => boolean | void;

/**
 * Sideways swipe for a scrolling page (D64): mostly-vertical drags are left to the scroll,
 * mostly-sideways ones move the page and, far enough or flicked, call onRight or onLeft.
 * Touch and pen only: with a mouse, a drag selects text, and the arrow keys do Done and Later.
 * One finger at a time; once a swipe fires, input is ignored until the page goes.
 */
export function useSwipe({ onRight, onLeft }: { onRight?: SwipeAction; onLeft?: SwipeAction }) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const handlers = useRef({ onRight, onLeft });
  useEffect(() => {
    handlers.current = { onRight, onLeft };
  }, [onRight, onLeft]);

  const state = useRef({
    id: -1,
    x: 0,
    y: 0,
    live: false,
    d: 0,
    fired: false,
    timer: 0 as unknown as ReturnType<typeof setTimeout>,
    pending: null as SwipeAction | null,
    /** Last event time of each pointer that is down, to spot a second finger. */
    down: new Map<number, number>(),
  });
  // Leaving the page mid-fly-out still carries out the swipe the user made.
  useEffect(() => {
    const s = state.current;
    return () => {
      clearTimeout(s.timer);
      const go = s.pending;
      s.pending = null;
      go?.();
    };
  }, []);

  const input = useMemo<SwipeInput>(() => {
    const flick = flickTracker();
    const reset = () => {
      const s = state.current;
      s.id = -1;
      s.live = false;
      setDragging(false);
    };
    return {
      down(p) {
        const s = state.current;
        if (s.fired || !p.touch) return;
        for (const [id, t] of s.down) if (p.t - t > STALE_POINTER_MS) s.down.delete(id);
        s.down.set(p.id, p.t);
        // A second finger (a pinch) ends the drag instead of joining it; so does a zoomed-in page.
        if (s.down.size > 1 || zoomedIn()) {
          reset();
          setDx(0);
          return;
        }
        s.id = p.id;
        s.x = p.x;
        s.y = p.y;
        s.live = false;
        flick.start(p.x, p.t);
      },
      move(p) {
        const s = state.current;
        if (s.down.has(p.id)) s.down.set(p.id, p.t);
        if (s.fired || p.id !== s.id) return false;
        const d = p.x - s.x;
        const v = p.y - s.y;
        if (!s.live) {
          if (Math.abs(v) > 8 && Math.abs(v) > Math.abs(d)) {
            s.id = -1;
            return false;
          }
          if (Math.abs(d) < 8) return false;
          s.live = true;
          setDragging(true);
        }
        flick.move(p.x, p.t);
        s.d = d;
        setDx(d);
        return true;
      },
      up(p) {
        const s = state.current;
        s.down.delete(p.id);
        if (s.fired || p.id !== s.id) return;
        const was = s.live;
        reset();
        if (!was) return;
        const dir = swipeDirection(s.d, flick.speed(p.t));
        const go = dir === 1 ? handlers.current.onRight : dir === -1 ? handlers.current.onLeft : undefined;
        if (!go) return setDx(0);
        s.fired = true;
        s.pending = go;
        haptic();
        setDx(dir * window.innerWidth);
        s.timer = setTimeout(() => {
          s.pending = null;
          // Declined (already done, offline queue missing): bring the page back.
          if (go() === false) {
            s.fired = false;
            setDx(0);
          }
        }, 160);
      },
      cancel() {
        const s = state.current;
        s.down.clear();
        if (s.fired) return;
        reset();
        setDx(0);
      },
    };
  }, []);

  const style: React.CSSProperties = {
    transform: dx ? `translateX(${dx}px)` : undefined,
    transition: dragging ? "none" : "transform 200ms cubic-bezier(0.2,0.8,0.2,1)",
  };
  return { dx, input, style };
}
