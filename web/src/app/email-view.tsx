"use client";

import { useEffect, useRef, useState } from "react";
import type { ThreadMessage } from "@/server/threads";

/**
 * The email exactly as it was sent (D61): every message of a thread, full width on phones, with
 * the sender, recipients and date above each. No summary here; the card in front has that.
 */
/** `still`: inside a swipe card, the email frame lets touches through, so a swipe or scroll works anywhere. */
export function MessageList({ messages, still = false }: { messages: ThreadMessage[]; still?: boolean }) {
  return (
    <div className="space-y-3">
      {messages.map((m) => (
        <MessageBlock key={m.id} m={m} still={still} />
      ))}
    </div>
  );
}

function MessageBlock({ m, still }: { m: ThreadMessage; still: boolean }) {
  const name = m.isSentByUser ? "You" : (m.from.name ?? m.from.email ?? "Unknown sender");
  return (
    <article className="-mx-4 overflow-hidden border-y border-zinc-200/80 bg-white sm:mx-0 sm:rounded-[1.75rem] sm:border dark:border-zinc-800 dark:bg-zinc-950">
      <header className="flex items-start gap-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-5">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-zinc-100 text-[15px] font-extrabold text-ink dark:bg-zinc-800 dark:text-white">
          {name.trim().charAt(0).toUpperCase() || "?"}
        </span>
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
        <EmailHtml html={m.html} still={still} />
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
 */
export function EmailHtml({ html, still = false }: { html: string; still?: boolean }) {
  const [showImages, setShowImages] = useState(false);
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const hasRemoteImages = /<img[^>]+src=["']?https?:/i.test(html) || /url\(\s*['"]?https?:/i.test(html);

  const imgSrc = showImages ? "data: cid: https: http:" : "data: cid:";
  const doc = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:">
<base target="_blank">
<style>html,body{margin:0}body{padding:4px 16px 20px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b;background:#fff;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{color:#d2042d}</style>
</head><body>${html}</body></html>`;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let observer: ResizeObserver | null = null;
    const fit = () => {
      const d = el.contentDocument;
      if (!d?.body) return;
      d.body.style.zoom = "";
      const wide = d.documentElement.scrollWidth;
      const room = el.clientWidth;
      if (wide > room + 2) d.body.style.zoom = String(Math.max(0.3, room / wide));
      setHeight(Math.min(Math.max(d.documentElement.scrollHeight, 60), 40000));
    };
    const onLoad = () => {
      fit();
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
    };
  }, [doc]);

  return (
    <div>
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
