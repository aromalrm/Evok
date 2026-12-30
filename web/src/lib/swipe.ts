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

/** How long a released page takes to turn away or settle back (ms). */
export const TURN_MS = 420;
/** When the turned page is out of sight, so the next one can take its place (ms). */
export const TURNED_AWAY_MS = 260;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** D77: how long a released inbox card takes to fly off or spring back (ms). */
export const TILT_MS = 380;
/** The most an inbox card leans while dragged (degrees). */
const TILT_MAX = 14;

/**
 * D77: an inbox card leans with the finger, like a card picked off a deck: it moves with the
 * finger and tips towards it, pivoting below its bottom edge. Let go early and it springs back
 * upright; past the swipe point it flies off that side, tipping further. `turn` (0 to 1) says how
 * far it is from leaving, so the deck behind can come forward. With reduced motion, it just slides.
 */
export function cardTilt(dx: number, opts: { width: number; dragging: boolean; leaving: boolean }) {
  const w = Math.max(opts.width, 1);
  const turn = opts.leaving ? 1 : Math.min(Math.abs(dx) / (w * 0.6), 1);
  const ease = opts.leaving ? "cubic-bezier(0.2,0.7,0.3,1)" : "cubic-bezier(0.2,0.9,0.3,1.25)";
  const transition = opts.dragging && !opts.leaving ? "none" : `transform ${TILT_MS}ms ${ease}`;
  if (prefersReducedMotion()) {
    return { turn, card: { transform: dx ? `translateX(${dx}px)` : undefined, transition } as React.CSSProperties };
  }
  const lean = Math.max(-1, Math.min(1, dx / w)) * TILT_MAX * (opts.leaving ? 1.6 : 1);
  const card: React.CSSProperties = {
    transformOrigin: "50% 120%",
    transform: dx ? `translateX(${dx}px) rotate(${lean.toFixed(2)}deg)` : undefined,
    transition,
  };
  return { turn, card };
}

/**
 * D77: where each card behind the top one sits in the fanned deck: the next card leans out on the
 * right, the one after on the left, each a little smaller and lower. As the top card is dragged
 * away (`--turn` on the deck, 0 to 1) the next card swings in to the middle, so it is upright
 * and full size by the time it is on top. Cards further back keep their place until they move up.
 */
export function fanStyle(depth: number, reducedMotion = prefersReducedMotion()): React.CSSProperties {
  if (depth === 0) return { zIndex: 10 };
  const side = depth % 2 === 1 ? 1 : -1;
  const spread = Math.ceil(depth / 2);
  const angle = side * 4.5 * spread;
  const x = side * 7 * spread;
  const scale = 1 - 0.05 * depth;
  const y = 2.5 * depth;
  const transition = reducedMotion ? undefined : `transform ${TILT_MS}ms cubic-bezier(0.2,0.9,0.3,1)`;
  if (depth === 1) {
    // (1 - turn) of the way from the middle to its place in the fan.
    const rest = "(1 - var(--turn, 0))";
    return {
      zIndex: 9,
      transformOrigin: "50% 100%",
      transform: `translate(calc(${x}% * ${rest}), calc(${y}% * ${rest})) rotate(calc(${angle}deg * ${rest})) scale(calc(${scale} + ${1 - scale} * var(--turn, 0)))`,
      transition,
    };
  }
  return { zIndex: 10 - depth, transformOrigin: "50% 100%", transform: `translate(${x}%, ${y}%) rotate(${angle}deg) scale(${scale})`, transition };
}

/**
 * D99 (preview): a neat stack on PC instead of the fan. The next two cards sit straight behind the
 * top one, a little smaller, showing only a thin edge above it; the fourth waits hidden. The next
 * card grows into place as the top one is dragged away (--turn), as in the fan.
 */
export function stackStyle(depth: number, reducedMotion = prefersReducedMotion()): React.CSSProperties {
  if (depth === 0) return { zIndex: 10 };
  const transition = reducedMotion ? undefined : `transform ${TILT_MS}ms cubic-bezier(0.2,0.9,0.3,1), opacity ${TILT_MS}ms`;
  const lift = 3.2 * Math.min(depth, 2);
  const scale = 1 - 0.05 * Math.min(depth, 2);
  const base = { zIndex: 10 - depth, transformOrigin: "50% 0%", transition };
  if (depth === 1) {
    const rest = "(1 - var(--turn, 0))";
    return { ...base, transform: `translateY(calc(-${lift}% * ${rest})) scale(calc(${scale} + ${1 - scale} * var(--turn, 0)))` };
  }
  return { ...base, transform: `translateY(-${lift}%) scale(${scale})`, opacity: depth > 2 ? 0 : 1 };
}

/**
 * D71: a swipe turns the card like a page in a book. It hinges on the edge away from the finger,
 * and its free edge stays under the finger (the turn angle is worked out from how far it moved).
 * Let go early and it settles back flat; past the swipe point it turns away and is gone at 90°,
 * showing what's underneath. `side` is the last direction, so the hinge doesn't jump on the way
 * back. With reduced motion, the card just slides.
 */
export function pageTurn(dx: number, opts: { width: number; dragging: boolean; leaving: boolean; side: 1 | -1 }) {
  const side = dx > 0 ? 1 : dx < 0 ? -1 : opts.side;
  const progress = Math.min(Math.abs(dx) / Math.max(opts.width, 1), 2);
  const angle = opts.leaving ? 180 : (Math.acos(Math.max(-1, 1 - progress)) * 180) / Math.PI;
  const ease = opts.leaving ? "cubic-bezier(0.35,0.6,0.4,1)" : "cubic-bezier(0.2,0.9,0.3,1.15)";
  const transition = opts.dragging && !opts.leaving ? "none" : `transform ${TURN_MS}ms ${ease}`;
  if (prefersReducedMotion()) {
    return { side, turn: Math.min(progress, 1), card: { transform: dx ? `translateX(${dx}px)` : undefined, transition } as React.CSSProperties, shade: { opacity: 0 } as React.CSSProperties };
  }
  const card: React.CSSProperties = {
    // Dragged right: hinged on the right edge, the left edge turns away into the screen; and the
    // reverse. Turning away keeps the page inside the card's space (towards you, it grew over the
    // top bar and the tab bar).
    transformOrigin: side === 1 ? "right center" : "left center",
    transform: angle ? `perspective(1600px) rotateY(${-side * angle}deg)` : undefined,
    backfaceVisibility: "hidden",
    transition,
  };
  const shade: React.CSSProperties = {
    // The lifted edge darkens as it turns, like paper curving away from the light.
    backgroundImage: `linear-gradient(to ${side === 1 ? "left" : "right"}, rgb(0 0 0 / 0) 20%, rgb(0 0 0 / 0.38) 100%)`,
    opacity: Math.min(angle / 90, 1),
    transition: opts.dragging && !opts.leaving ? "none" : `opacity ${TURN_MS}ms ease`,
  };
  return { side, turn: Math.min(angle / 90, 1), card, shade };
}

/**
 * Sideways swipe for a scrolling page (D64): mostly-vertical drags are left to the scroll,
 * mostly-sideways ones move the page and, far enough or flicked, call onRight or onLeft.
 * Touch and pen only: with a mouse, a drag selects text, and the arrow keys do Done and Later.
 * One finger at a time; once a swipe fires, input is ignored until the page goes.
 */
export function useSwipe({ onRight, onLeft }: { onRight?: SwipeAction; onLeft?: SwipeAction }) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [side, setSide] = useState<1 | -1>(1);
  const [width, setWidth] = useState(390);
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
        if (typeof window !== "undefined") setWidth(window.innerWidth);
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
        if (d) setSide(d > 0 ? 1 : -1);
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
        setLeaving(true);
        setDx(dir * window.innerWidth);
        s.timer = setTimeout(() => {
          s.pending = null;
          // Declined (already done, offline queue missing): bring the page back.
          if (go() === false) {
            s.fired = false;
            setLeaving(false);
            setDx(0);
          }
        }, TURNED_AWAY_MS);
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

  const turn = pageTurn(dx, { width, dragging, leaving, side });
  return { dx, input, style: turn.card, shade: turn.shade };
}
