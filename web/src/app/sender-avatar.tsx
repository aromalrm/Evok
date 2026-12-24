"use client";

import { useEffect, useState } from "react";
import { brandColor, type Brand } from "@/lib/brand-color";
import { logoUrl } from "@/lib/logo-domain";

/** Logos that failed to load this session: show initials straight away next time. */
const failed = new Set<string>();

/** Up to two initials: "Priya Natarajan" → "PN", "stripe" → "S". */
export function initialsOf(name: string, max = 2): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[words.length - 1]] : words).map((w) => w.charAt(0).toUpperCase());
  return letters.slice(0, max).join("") || "?";
}

/**
 * D68: a sender's picture. Companies (Notion, Supabase, CodeRabbit…) show their logo, fetched by
 * Evok's server; people and anything without a logo keep their initials. `className` sizes the
 * circle and styles the initials; `logoClassName` is the backing (white) behind a logo.
 */
export function SenderAvatar({
  name,
  email,
  className,
  logoClassName = "bg-white",
  max = 1,
}: {
  name: string;
  email: string | null | undefined;
  className: string;
  logoClassName?: string;
  max?: number;
}) {
  const url = logoUrl(email, name);
  const [ok, setOk] = useState<boolean | null>(null);
  // D70: a logo seen before comes from the browser's cache in a frame: no fade for it. Until
  // it has loaded, the initials show, never an empty circle.
  const [known] = useState(() => Boolean(url && logoKnown(url)));
  const [bad, setBad] = useState(() => !!url && failed.has(url));
  const show = url && !bad;
  return (
    <span aria-hidden className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full ${className}`}>
      {!(show && ok) && initialsOf(name, max)}
      {show && ok && <span className={`absolute inset-0 rounded-full ${logoClassName}`} />}
      {show && (
        // eslint-disable-next-line @next/next/no-img-element -- a private, per-user proxy behind the session
        <img
          src={url}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            // A 16-pixel favicon looks broken blown up: keep the initials instead.
            if (e.currentTarget.naturalWidth > 0 && e.currentTarget.naturalWidth < 24) {
              failed.add(url);
              setBad(true);
            } else setOk(true);
          }}
          onError={() => {
            failed.add(url);
            setBad(true);
          }}
          className={`absolute inset-[18%] h-[64%] w-[64%] rounded-[12%] object-contain ${known ? "" : "transition-opacity duration-200"} ${ok ? "" : "opacity-0"}`}
        />
      )}
    </span>
  );
}

/**
 * D70: brand colours, kept on this device so a sender seen before has their colour the moment
 * their card appears, with no wait for the logo. Only a colour and the logo's Evok address are
 * kept (the address names the sender's domain or app, as the browser's own cache already does).
 */
const STORE = "evok:brand:v1";
const MAX_KEPT = 400;
/** url → its brand colour (null: the logo loaded but has no colour to use). */
const colors = new Map<string, Brand | null>();
let restored = false;

function restore() {
  if (restored || typeof window === "undefined") return;
  restored = true;
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORE) ?? "[]") as [string, string | null, boolean?][];
    for (const [url, color, light] of saved) {
      if (typeof url === "string" && url.startsWith("/api/logo?") && !colors.has(url)) {
        colors.set(url, typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? { color, light: Boolean(light) } : null);
      }
    }
  } catch {
    /* nothing saved, or unreadable: start fresh */
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const rows = [...colors].slice(-MAX_KEPT).map(([url, b]) => (b ? [url, b.color, b.light] : [url, null]));
      window.localStorage.setItem(STORE, JSON.stringify(rows));
    } catch {
      /* storage full or blocked: colours still work for this visit */
    }
  }, 500);
}

/** True when this logo has loaded before, so it can be shown at once without a fade. */
export function logoKnown(url: string): boolean {
  restore();
  return colors.has(url) && !failed.has(url);
}

/** Reads a loaded logo's pixels on a small canvas. The logo comes from Evok itself, so it's allowed. */
function readBrand(img: HTMLImageElement): Brand | null {
  try {
    const size = 40;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    return brandColor(ctx.getImageData(0, 0, size, size).data, size);
  } catch {
    return null;
  }
}

const loading = new Map<string, Promise<Brand | null>>();

/** Loads a logo once (into the browser's cache too) and reads its colour. */
function loadBrand(url: string): Promise<Brand | null> {
  restore();
  if (colors.has(url)) return Promise.resolve(colors.get(url) ?? null);
  if (failed.has(url)) return Promise.resolve(null);
  let p = loading.get(url);
  if (!p) {
    p = new Promise<Brand | null>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        loading.delete(url);
        // A 16-pixel favicon looks broken blown up: SenderAvatar keeps the initials for it.
        if (img.naturalWidth < 24) {
          failed.add(url);
          return resolve(null);
        }
        const brand = readBrand(img);
        colors.set(url, brand);
        save();
        resolve(brand);
      };
      img.onerror = () => {
        loading.delete(url);
        failed.add(url);
        resolve(null);
      };
      img.src = url;
    });
    loading.set(url, p);
  }
  return p;
}

/**
 * D70: gets the next cards' logos and colours ready before they're shown, a few at a time so
 * the card on screen is never kept waiting.
 */
export function prefetchSenders(senders: { email?: string | null; name?: string | null }[]) {
  const urls = [...new Set(senders.map((s) => logoUrl(s.email, s.name)).filter((u): u is string => Boolean(u)))];
  let next = 0;
  const run = (): Promise<void> | void => {
    const url = urls[next++];
    if (url) return loadBrand(url).then(run);
  };
  for (let i = 0; i < 3; i++) void run();
}

/**
 * D69: the sender's brand colour for the card behind their logo, or null (people, no logo, or
 * the logo can't be read). Uses the same logo request as SenderAvatar, so the browser asks once.
 * D70: known at once for a sender seen before (kept on the device) or loaded ahead.
 */
export function useBrandColor(email: string | null | undefined, name?: string | null): Brand | null {
  const url = logoUrl(email, name);
  const [read, setRead] = useState<{ url: string; brand: Brand | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    void loadBrand(url).then((brand) => live && setRead({ url, brand }));
    return () => {
      live = false;
    };
  }, [url]);
  if (!url) return null;
  if (read?.url === url) return read.brand;
  restore();
  return colors.get(url) ?? null;
}
