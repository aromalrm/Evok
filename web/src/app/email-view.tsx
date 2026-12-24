"use client";

import { SenderAvatar } from "./sender-avatar";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { swipePoint, usePageZoomed, type SwipeInput } from "@/lib/swipe";
import type { ThreadMessage } from "@/server/threads";

/**
 * The email exactly as it was sent (D61): every message of a thread, full width on phones, with
 * the sender, recipients and date above each. No summary here; the card in front has that.
 */
/** `still`: inside a swipe card, the email frame lets touches through, so a swipe or scroll works anywhere. */
/** `swipe`: drags inside an HTML email are passed up, so the opened email can be swiped anywhere (D64). */
// Memoised: the opened email re-renders on every swipe move, and an HTML email is costly to rebuild.
export const MessageList = memo(function MessageList({ messages, still = false, swipe }: { messages: ThreadMessage[]; still?: boolean; swipe?: SwipeInput }) {
  return (
    <div className={still ? "" : "space-y-3"}>
      {messages.map((m) => (
        <MessageBlock key={m.id} m={m} still={still} swipe={swipe} />
      ))}
    </div>
  );
});

function MessageBlock({ m, still, swipe }: { m: ThreadMessage; still: boolean; swipe?: SwipeInput }) {
  const name = m.isSentByUser ? "You" : (m.from.name ?? m.from.email ?? "Unknown sender");
  return (
    <article
      className={
        still
          ? "overflow-hidden border-t border-zinc-200/80 bg-white first:border-t-0 dark:border-zinc-800 dark:bg-zinc-950"
          : "-mx-4 overflow-hidden border-y border-zinc-200/80 bg-white sm:mx-0 sm:rounded-[1.75rem] sm:border dark:border-zinc-800 dark:bg-zinc-950"
      }
    >
      <header className="flex items-start gap-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-5">
        <SenderAvatar name={name} email={m.isSentByUser ? null : m.from.email} className="h-10 w-10 bg-zinc-100 text-[15px] font-extrabold text-ink dark:bg-zinc-800 dark:text-white" logoClassName="bg-white ring-1 ring-zinc-200 dark:ring-zinc-700" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate font-semibold">{name}</p>
            <time className="shrink-0 text-xs text-zinc-500" dateTime={m.sentAt}>
              {new Date(m.sentAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          </div>
          {m.from.email && !m.isSentByUser && m.from.name && <p className="truncate text-xs text-zinc-500">{m.from.email}</p>}
          {m.to && <p className="truncate text-xs text-zinc-500">To: {m.to}</p>}
          {m.cc && <p className="truncate text-xs text-zinc-500">Cc: {m.cc}</p>}
        </div>
      </header>
      {m.html ? (
        <EmailHtml html={m.html} still={still} swipe={swipe} />
      ) : (
        <p className="whitespace-pre-wrap break-words px-4 pb-5 pt-1 text-[15px] leading-relaxed text-ink sm:px-6 dark:text-zinc-100">{m.text ?? "(empty message)"}</p>
      )}
    </article>
  );
}

/**
 * Renders sanitised email HTML in a sandboxed frame: no scripts (no allow-scripts), and a CSP
 * that blocks remote images and fonts until the user asks for them. Emails laid out wider than
 * the screen (most newsletters are 600-700px) are scaled down to fit, as mail apps do.
 * D69: the fit measures both edges (content centred wider than the screen spills off the left
 * too), refits when the frame changes width, and long code lines wrap instead of shrinking.
 */
/**
 * How much room the email's content needs, in frame pixels: `span` runs from the furthest left
 * anything sticks out to the furthest right; `widest` is the widest single block plus the page's
 * side padding (blocks centred wider than the screen spill off both edges, and once there is room
 * they sit back in the middle). Things placed fully off-screen on purpose (hidden preview lines at
 * left:-9999px) don't count.
 */
function contentSize(d: Document, room: number, zoom: number): { span: number; widest: number } {
  let left = 0;
  let right = d.documentElement.scrollWidth;
  let widest = 0;
  // Newer browsers report positions inside a zoomed body already scaled, older ones don't.
  const box = d.body.getBoundingClientRect().width;
  const k = zoom === 1 || box === 0 ? 1 : (zoom * d.body.offsetWidth) / box;
  const all = d.body.getElementsByTagName("*");
  for (let i = 0; i < all.length && i < 4000; i++) {
    const r = all[i].getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const l = r.left * k;
    const rt = r.right * k;
    if (rt <= 0 || l >= room) continue;
    if (l < left) left = l;
    if (rt > right) right = rt;
    if (rt - l > widest) widest = rt - l;
  }
  const css = getComputedStyle(d.body);
  const pad = (parseFloat(css.paddingLeft) + parseFloat(css.paddingRight)) * zoom || 0;
  return { span: right - left, widest: Math.max(right, widest + pad) };
}

export function EmailHtml({ html, still = false, swipe }: { html: string; still?: boolean; swipe?: SwipeInput }) {
  const [showImages, setShowImages] = useState(false);
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const swipeRef = useRef(swipe);
  useEffect(() => {
    swipeRef.current = swipe;
  }, [swipe]);
  const zoomed = usePageZoomed();
  const canSwipe = Boolean(swipe);
  const hasRemoteImages = useMemo(() => /<img[^>]+src=["']?https?:/i.test(html) || /url\(\s*['"]?https?:/i.test(html), [html]);

  const imgSrc = showImages ? "data: cid: https: http:" : "data: cid:";
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:">
<base target="_blank">
<style>html,body{margin:0}body{padding:4px 16px 20px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b;background:#fff;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}a{color:#d2042d}${still ? "html,body{overflow:hidden}" : ""}${canSwipe ? "html{touch-action:pan-y pinch-zoom}" : ""}</style>
</head><body>${html}</body></html>`, [html, imgSrc, still, canSwipe]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let observer: ResizeObserver | null = null;
    let lastRoom = -1;
    const fit = () => {
      const d = el.contentDocument;
      const room = el.clientWidth;
      if (!d?.body || room === 0) return;
      lastRoom = room;
      d.body.style.zoom = "";
      // Always shrink to the width (sideways is for swiping, never panning); pinch to zoom in.
      // A few passes, because shrinking can reflow what's centred.
      // Size to the widest block first, then shrink a little more while anything still spills out.
      let zoom = 1;
      for (let pass = 0; pass < 4; pass++) {
        const size = contentSize(d, room, zoom);
        const need = pass === 0 ? size.widest : size.span;
        if (need <= room + 2) break;
        zoom = Math.max(0.1, zoom * (room / need));
        d.body.style.zoom = String(zoom);
      }
      setHeight(Math.min(Math.max(d.documentElement.scrollHeight, 60), 40000));
    };
    // The frame can change width without the window resizing (a card settling, a panel opening).
    const sized = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => el.clientWidth !== lastRoom && fit()) : null;
    sized?.observe(el);
    // Pointer events inside the frame don't reach the page; pass drags up in page coordinates.
    // The frame's own box moves with the page as it slides, which is what keeps dx right.
    const page = (e: PointerEvent) => swipePoint(e, el.getBoundingClientRect());
    const down = (e: PointerEvent) => swipeRef.current?.down(page(e));
    const move = (e: PointerEvent) => {
      if (swipeRef.current?.move(page(e))) e.preventDefault();
    };
    const up = (e: PointerEvent) => swipeRef.current?.up(page(e));
    const cancel = () => swipeRef.current?.cancel();
    let listening: Document | null = null;
    const unlisten = () => {
      listening?.removeEventListener("pointerdown", down);
      listening?.removeEventListener("pointermove", move);
      listening?.removeEventListener("pointerup", up);
      listening?.removeEventListener("pointercancel", cancel);
      listening = null;
    };
    const onLoad = () => {
      fit();
      unlisten();
      const d = el.contentDocument;
      if (d && swipeRef.current) {
        d.addEventListener("pointerdown", down);
        d.addEventListener("pointermove", move);
        d.addEventListener("pointerup", up);
        d.addEventListener("pointercancel", cancel);
        listening = d;
      }
      observer?.disconnect();
      const body = el.contentDocument?.body;
      if (body && typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => setHeight(Math.min(Math.max(el.contentDocument?.documentElement.scrollHeight ?? 60, 60), 40000)));
        observer.observe(body);
      }
    };
    el.addEventListener("load", onLoad);
    window.addEventListener("resize", fit);
    if (el.contentDocument?.readyState === "complete") onLoad();
    return () => {
      el.removeEventListener("load", onLoad);
      window.removeEventListener("resize", fit);
      observer?.disconnect();
      sized?.disconnect();
      unlisten();
    };
  }, [doc, still, canSwipe]);

  // Pinch-zoomed in, the email must pan sideways too; at normal size, sideways is for swiping.
  useEffect(() => {
    const root = frame.current?.contentDocument?.documentElement;
    if (root && canSwipe) root.style.setProperty("touch-action", zoomed ? "auto" : "");
  }, [zoomed, canSwipe]);

  return (
    // data-email-frame: on the inbox card the frame takes no pointer, so a mouse drag here swipes.
    <div data-email-frame="">
      {hasRemoteImages && !showImages && (
        <button onClick={() => setShowImages(true)} className="mx-4 mb-2 rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-600 sm:mx-6 dark:bg-zinc-800 dark:text-zinc-300">
          Images blocked for privacy · Show images
        </button>
      )}
      <iframe
        ref={frame}
        title="Email content"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={doc}
        className={`block w-full bg-white ${still ? "pointer-events-none" : ""}`}
        style={{ height }}
      />
    </div>
  );
}
