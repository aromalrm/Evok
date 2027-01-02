"use client";

import { SenderAvatar } from "./sender-avatar";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { swipePoint, usePageZoomed, type SwipeInput } from "@/lib/swipe";
import type { ThreadMessage } from "@/server/threads";
import type { Invite } from "@/server/invite";
import { ApiError } from "@/lib/api";
import { ANSWER_LABEL, calendarAccessUrl, readStatus, rememberAnswer, sendAnswer, type Answer, type InviteRef, type InviteStatus } from "./invite-answer";

/**
 * The email exactly as it was sent (D61): every message of a thread, full width on phones, with
 * the sender, recipients and date above each. No summary here; the card in front has that.
 */
/** `still`: inside a swipe card, the email frame lets touches through, so a swipe or scroll works anywhere. */
/** `swipe`: drags inside an HTML email are passed up, so the opened email can be swiped anywhere (D64). */
// Memoised: the opened email re-renders on every swipe move, and an HTML email is costly to rebuild.
/** `fold` (D100): in threads of three or more, earlier messages fold to one line each and open on a tap; the user's own messages get a light tint. */
export const MessageList = memo(function MessageList({ messages, still = false, swipe, fold = false }: { messages: ThreadMessage[]; still?: boolean; swipe?: SwipeInput; fold?: boolean }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const folds = fold && messages.length >= 3;
  return (
    <div className={still ? "" : folds ? "space-y-2" : "space-y-3"}>
      {messages.map((m, i) =>
        folds && i < messages.length - 1 && !opened.has(m.id) ? (
          <FoldedMessage key={m.id} m={m} onOpen={() => setOpened((s) => new Set(s).add(m.id))} />
        ) : (
          <MessageBlock key={m.id} m={m} still={still} swipe={swipe} tint={fold} />
        ),
      )}
    </div>
  );
});

/** The first words of a message, as plain text (an HTML email's tags dropped), for a folded row. */
export function snippetOf(m: Pick<ThreadMessage, "text" | "html">): string {
  const raw = m.text ?? (m.html ?? "").replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  return raw
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function FoldedMessage({ m, onOpen }: { m: ThreadMessage; onOpen: () => void }) {
  const name = m.isSentByUser ? "You" : (m.from.name ?? m.from.email ?? "Unknown sender");
  return (
    <button
      onClick={onOpen}
      aria-label={`Show the message from ${name}`}
      className={`-mx-4 flex w-[calc(100%+2rem)] items-center gap-3 border-y border-zinc-200/80 px-4 py-3 text-left transition hover:bg-zinc-50 sm:mx-0 sm:w-full sm:rounded-2xl sm:border sm:px-5 dark:border-zinc-800 dark:hover:bg-zinc-900 ${m.isSentByUser ? "bg-cherry/[0.035] dark:bg-zinc-900" : "bg-white dark:bg-zinc-950"}`}
    >
      <SenderAvatar name={name} email={m.isSentByUser ? null : m.from.email} className="h-8 w-8 shrink-0 bg-zinc-100 text-xs font-extrabold text-ink dark:bg-zinc-800 dark:text-white" logoClassName="bg-white ring-1 ring-zinc-200 dark:ring-zinc-700" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-sm font-semibold">{name}</span>
          <time className="shrink-0 text-xs text-zinc-500" dateTime={m.sentAt}>
            {new Date(m.sentAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          </time>
        </span>
        <span className="block truncate text-sm text-zinc-500">{snippetOf(m) || "(empty message)"}</span>
      </span>
    </button>
  );
}

function MessageBlock({ m, still, swipe, tint = false }: { m: ThreadMessage; still: boolean; swipe?: SwipeInput; tint?: boolean }) {
  const name = m.isSentByUser ? "You" : (m.from.name ?? m.from.email ?? "Unknown sender");
  const bg = tint && m.isSentByUser ? "bg-[#fdf6f8] dark:bg-zinc-900" : "bg-white dark:bg-zinc-950";
  return (
    <article
      className={
        still
          ? "overflow-hidden border-t border-zinc-200/80 bg-white first:border-t-0 dark:border-zinc-800 dark:bg-zinc-950"
          : `-mx-4 overflow-hidden border-y border-zinc-200/80 sm:mx-0 sm:rounded-[1.75rem] sm:border dark:border-zinc-800 ${bg}`
      }
    >
      <header className="flex items-start gap-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-5">
        <SenderAvatar name={name} email={m.isSentByUser ? null : m.from.email} className="h-10 w-10 bg-zinc-100 text-[0.9375rem] font-extrabold text-ink dark:bg-zinc-800 dark:text-white" logoClassName="bg-white ring-1 ring-zinc-200 dark:ring-zinc-700" />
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
      {m.invite && <InviteCard invite={m.invite} />}
      {m.preview && <PreviewNotice gmailUrl={m.gmailUrl} />}
      {m.html ? (
        <EmailHtml html={m.html} still={still} swipe={swipe} />
      ) : (
        <p className="whitespace-pre-wrap break-words px-4 pb-5 pt-1 text-[0.9375rem] leading-relaxed text-ink sm:px-6 dark:text-zinc-100">
          {m.preview ? withoutLinks(m.text ?? "") : linkify(m.text ?? "(empty message)")}
        </p>
      )}
      {m.shortened && (
        <p className="px-4 pb-4 text-xs font-medium text-zinc-500 sm:px-6">This long thread is shortened here to load quickly. Open it in Gmail to see this message in full.</p>
      )}
      {m.attachments && m.attachments.length > 0 && <Attachments files={m.attachments} />}
    </article>
  );
}

/**
 * D117: Gmail couldn't be reached and this older email has only Evok's short copy. Say so
 * plainly, rather than pass a preview off as the whole email; Evok keeps trying meanwhile.
 */
function PreviewNotice({ gmailUrl }: { gmailUrl?: string }) {
  return (
    <div role="note" className="mx-4 mb-3 mt-1 flex items-start gap-3 rounded-2xl bg-zinc-100 px-4 py-3 text-sm sm:mx-6 dark:bg-zinc-900">
      <span aria-hidden className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-cherry" />
      <p className="min-w-0 flex-1 text-zinc-700 dark:text-zinc-300">
        <span className="font-semibold text-ink dark:text-white">Short preview.</span> Gmail is busy, so the full email couldn&rsquo;t load yet. It appears here on its own.
      </p>
      {gmailUrl && (
        <a href={gmailUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-full bg-ink px-3 py-1.5 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-white dark:text-ink dark:hover:bg-zinc-200">
          Open in Gmail
        </a>
      )}
    </div>
  );
}

/** Google Calendar's "new event" page with the invite's details filled in (nothing is saved until the user does). */
export function googleCalendarLink(inv: Invite): string {
  const stamp = (iso: string, day: boolean) => (day ? iso.slice(0, 10).replace(/-/g, "") : iso.replace(/[-:]/g, "").replace(/\.\d{3}/, ""));
  const endIso = inv.end ?? (inv.allDay ? new Date(Date.parse(inv.start) + 86_400_000).toISOString() : new Date(Date.parse(inv.start) + 3_600_000).toISOString());
  const q = new URLSearchParams({ action: "TEMPLATE", text: inv.title, dates: `${stamp(inv.start, inv.allDay)}/${stamp(endIso, inv.allDay)}` });
  if (inv.location) q.set("location", inv.location);
  return `https://calendar.google.com/calendar/render?${q}`;
}

/**
 * D115: a calendar invite, as a card above the email: a date block, the title, when and where.
 * "Add to Google Calendar" opens Google Calendar's own page with the details filled in.
 */
function InviteCard({ invite }: { invite: Invite }) {
  const start = new Date(invite.start);
  const opts = invite.allDay ? ({ timeZone: "UTC" } as const) : {};
  const month = start.toLocaleString(undefined, { month: "short", ...opts });
  const day = start.toLocaleString(undefined, { day: "numeric", ...opts });
  const weekday = start.toLocaleString(undefined, { weekday: "long", ...opts });
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const when = invite.allDay ? `${weekday}, all day` : `${weekday}, ${time(start)}${invite.end ? ` – ${time(new Date(invite.end))}` : ""}`;
  const cancelled = invite.method === "CANCEL";
  return (
    <section aria-label="Calendar invite" className="mx-4 mb-3 mt-1 rounded-2xl border border-zinc-200/80 bg-zinc-50 p-4 sm:mx-6 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex gap-4">
        <div aria-hidden className={`flex h-16 w-14 shrink-0 flex-col overflow-hidden rounded-xl bg-white text-center shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-950 dark:ring-zinc-700 ${cancelled ? "opacity-50" : ""}`}>
          <span className="bg-cherry py-0.5 text-[0.6875rem] font-bold uppercase tracking-wide text-white">{month}</span>
          <span className="flex flex-1 items-center justify-center text-2xl font-bold tracking-tight">{day}</span>
        </div>
        <div className="min-w-0 flex-1">
          {cancelled && <p className="text-xs font-bold uppercase tracking-wide text-cherry">Cancelled</p>}
          <p className={`font-semibold leading-snug ${cancelled ? "line-through decoration-zinc-400" : ""}`}>{invite.title}</p>
          <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{when}</p>
          {invite.location && <p className="truncate text-sm text-zinc-500">{invite.location}</p>}
          {invite.organizer && <p className="truncate text-xs text-zinc-500">From {invite.organizer}</p>}
        </div>
      </div>
      {!cancelled && (invite.uid && invite.accountId ? (
        <InviteAnswer invite={invite} accountId={invite.accountId} uid={invite.uid} recurrenceId={invite.recurrenceId ?? null} />
      ) : (
        <AddToCalendar invite={invite} />
      ))}
    </section>
  );
}

function AddToCalendar({ invite }: { invite: Invite }) {
  return (
    <a href={googleCalendarLink(invite)} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-white dark:text-ink dark:hover:bg-zinc-200">
      Add to Google Calendar
    </a>
  );
}

const ANSWER_ORDER: Answer[] = ["accepted", "tentative", "declined"];

/**
 * D120: Yes / Maybe / No, as in Gmail, answered in the person's Google Calendar (the organizer is
 * told). The first time, Google asks once for calendar access; the tap is kept and sent on return.
 */
function InviteAnswer({ invite, accountId, uid, recurrenceId }: { invite: Invite } & InviteRef) {
  const [status, setStatus] = useState<InviteStatus | null>(null);
  const [busy, setBusy] = useState<Answer | null>(null);
  const [ask, setAsk] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readStatus({ accountId, uid, recurrenceId })
      .then((s) => live && setStatus(s))
      .catch(() => live && setStatus({ state: "open" }));
    return () => {
      live = false;
    };
  }, [accountId, uid, recurrenceId]);

  if (status?.state === "not_invited") return null;
  if (status?.state === "not_in_calendar") return <AddToCalendar invite={invite} />;

  const chosen = busy ?? (status?.state === "answered" ? status.answer : null);
  const answer = async (a: Answer) => {
    if (busy) return;
    setError(null);
    if (status?.state === "needs_permission") return setAsk(a);
    setBusy(a);
    try {
      const s = await sendAnswer({ accountId, uid, recurrenceId, answer: a });
      if (s.state === "needs_permission") setAsk(a);
      else setStatus(s);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      if (code === "not_in_calendar") setStatus({ state: "not_in_calendar" });
      else setError(code === "calendar_not_enabled" ? "Answering invites isn't switched on yet." : "Couldn't send your answer. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-3.5">
      <p className="mb-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
        {status?.state === "answered" ? `You said ${ANSWER_LABEL[status.answer]}. The organizer knows.` : "Going?"}
      </p>
      <div role="group" aria-label="Your answer" className="grid grid-cols-3 gap-1.5">
        {ANSWER_ORDER.map((a) => {
          const on = chosen === a;
          return (
            <button
              key={a}
              type="button"
              aria-pressed={on}
              disabled={!!busy || status === null}
              onClick={() => void answer(a)}
              className={`h-10 rounded-full text-sm font-bold transition active:scale-[0.97] disabled:opacity-60 ${
                on
                  ? a === "declined"
                    ? "bg-ink text-white dark:bg-white dark:text-ink"
                    : "bg-cherry text-white shadow-[0_8px_18px_-10px_rgb(210_4_45/0.8)]"
                  : "bg-white text-ink ring-1 ring-zinc-200 hover:ring-zinc-300 dark:bg-zinc-950 dark:text-white dark:ring-zinc-700"
              }`}
            >
              {busy === a ? "…" : ANSWER_LABEL[a]}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-cherry">{error}</p>}
      {ask && (
        <div role="dialog" aria-label="Allow calendar access" className="mt-3 rounded-xl bg-white p-3.5 ring-1 ring-zinc-200 dark:bg-zinc-950 dark:ring-zinc-700">
          <p className="text-sm font-semibold text-ink dark:text-white">Let Evok answer invites?</p>
          <p className="mt-0.5 text-[0.8125rem] leading-snug text-zinc-600 dark:text-zinc-400">
            Google asks once for calendar access. Evok only sets your answer; your calendar stays in Google.
          </p>
          <div className="mt-3 flex gap-2">
            <a
              href={calendarAccessUrl(accountId)}
              onClick={() => rememberAnswer({ accountId, uid, recurrenceId, answer: ask, title: invite.title })}
              className="rounded-full bg-cherry px-4 py-2 text-[0.8125rem] font-bold text-white hover:bg-cherry-deep"
            >
              Continue with Google
            </a>
            <button type="button" onClick={() => setAsk(null)} className="rounded-full px-3 py-2 text-[0.8125rem] font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900">
              Not now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Renders sanitised email HTML in a sandboxed frame: no scripts (no allow-scripts), and a CSP
 * that allows no remote loads at all. D70: pictures show straight away because the server has
 * pointed them at Evok's own picture proxy and attachments ('self'); nothing else can load. Emails laid out wider than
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

/** Web addresses in a plain-text email become links, as in Gmail (D70). */
/**
 * D117: links in a plain-text email show as the site's name (app.example.com ↗), never a long
 * tracking address; the full address stays in the link, and shows on hover.
 */
function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <a key={i} href={p} title={p} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-baseline gap-0.5 whitespace-nowrap font-medium text-cherry underline decoration-cherry/40 underline-offset-2 hover:decoration-cherry">
        {linkLabel(p)}
        <span aria-hidden className="text-[0.8em]">↗</span>
      </a>
    ) : (
      p
    ),
  );
}

/** D117: a short copy's web addresses are often cut off part-way: drop them, keep the words. */
export function withoutLinks(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s*\(\s*$/, "")
    .trim();
}

export function linkLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** D70: the files an email carries, to open or download. Too big for Evok: open it in Gmail. */
function Attachments({ files }: { files: NonNullable<ThreadMessage["attachments"]> }) {
  return (
    <div className="flex flex-wrap gap-2 px-4 pb-5 pt-1 sm:px-6" data-attachments="">
      {files.map((f, i) => {
        // Only types Evok shows in place get a thumbnail (an iPhone HEIC photo downloads instead).
        const picture = /^image\/(png|jpe?g|gif|webp)$/.test(f.type);
        const href = f.url ?? f.gmailUrl;
        return (
          <a
            key={i}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            className="flex min-w-0 max-w-full items-center gap-2.5 rounded-2xl bg-zinc-100 py-2 pl-2 pr-3.5 text-sm transition hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
          >
            {picture && f.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- the user's own attachment, behind the session
              <img src={f.url} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
            ) : (
              <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white text-[0.625rem] font-extrabold uppercase text-cherry dark:bg-zinc-900">
                {(f.name.split(".").pop() ?? "file").slice(0, 4)}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink dark:text-zinc-100">{f.name}</span>
              <span className="block text-xs text-zinc-500">{f.url ? size(f.size) : `${size(f.size)} · open in Gmail`}</span>
            </span>
          </a>
        );
      })}
    </div>
  );
}

/**
 * The email's height as shown, after shrinking (D70). Some browsers report the page's height before
 * the zoom, which left a white gap under the email; the body's own box (flow-root, so it holds its
 * children's margins) is the shown height. The smaller of the two is the true one.
 */
function contentHeight(d: Document): number {
  const scroll = d.documentElement.scrollHeight;
  // Unshrunk, the page height is right, and it also counts anything placed outside the body.
  const zoomed = Boolean(d.body?.style.zoom) && d.body.style.zoom !== "1";
  const box = zoomed ? Math.ceil(d.body.getBoundingClientRect().bottom + (d.defaultView?.scrollY ?? 0)) : 0;
  const h = box > 0 ? Math.min(scroll, box) : scroll;
  return Math.min(Math.max(h, 60), 40000);
}

export function EmailHtml({ html, still = false, swipe }: { html: string; still?: boolean; swipe?: SwipeInput }) {
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const swipeRef = useRef(swipe);
  useEffect(() => {
    swipeRef.current = swipe;
  }, [swipe]);
  const zoomed = usePageZoomed();
  const canSwipe = Boolean(swipe);

  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:">
<base target="_blank">
<style>html,body{margin:0}body{display:flow-root;padding:4px 16px 20px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b;background:#fff;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}a{color:#d2042d}${still ? "html,body{overflow:hidden}" : ""}${canSwipe ? "html{touch-action:pan-y pinch-zoom}" : ""}</style>
</head><body>${html}</body></html>`, [html, still, canSwipe]);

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
      setHeight(contentHeight(d));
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
        observer = new ResizeObserver(() => el.contentDocument && setHeight(contentHeight(el.contentDocument)));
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
