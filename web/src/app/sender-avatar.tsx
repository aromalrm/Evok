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
          loading="lazy"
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
          className={`absolute inset-[18%] h-[64%] w-[64%] rounded-[12%] object-contain ${ok ? "" : "opacity-0"}`}
        />
      )}
    </span>
  );
}

/** Brand colours already read this session (null: no logo, or nothing to read). */
const colors = new Map<string, Brand | null>();

/** Reads a loaded logo's pixels on a small canvas. The logo comes from Evok itself, so it's allowed. */
function readBrand(img: HTMLImageElement): Brand | null {
  if (img.naturalWidth < 24) return null;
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

/**
 * D69: the sender's brand colour for the card behind their logo, or null (people, no logo, or
 * the logo can't be read). Uses the same logo request as SenderAvatar, so the browser asks once.
 */
export function useBrandColor(email: string | null | undefined, name?: string | null): Brand | null {
  const url = logoUrl(email, name);
  const [read, setRead] = useState<{ url: string; brand: Brand | null } | null>(null);
  useEffect(() => {
    if (!url || colors.has(url) || failed.has(url)) return;
    let live = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      const brand = readBrand(img);
      colors.set(url, brand);
      if (live) setRead({ url, brand });
    };
    img.onerror = () => colors.set(url, null);
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  if (!url) return null;
  if (read?.url === url) return read.brand;
  return colors.get(url) ?? null;
}
