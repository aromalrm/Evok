"use client";

import { AttachButton, AttachmentList, FILE_ERRORS, sendInit, useAttachments } from "./attach";
import { RecipientField } from "./recipients";
import { useEscape } from "./use-escape";
import { SenderAvatar } from "./sender-avatar";
import { appendWords, useDictation } from "@/lib/dictation";
import { Alien } from "./alien";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";
import { useKeyboardInset } from "@/lib/keyboard";
import type { ThreadMessage } from "@/server/threads";
import {
  swipePoint,
  usePageZoomed,
  useSwipe,
  type SwipeAction,
} from "@/lib/swipe";
import { MessageList } from "./email-view";

/** Gmail's folders, read live (D61). Same ids as the server's MAILBOXES. */
export const FOLDERS = [
  {
    id: "all",
    label: "All Mail",
    icon: (
      <path d="M4 7.5h16M4 7.5v10A1.5 1.5 0 0 0 5.5 19h13a1.5 1.5 0 0 0 1.5-1.5v-10M4 7.5 5.5 5h13L20 7.5M9.5 11.5h5" />
    ),
  },
  {
    id: "starred",
    label: "Starred",
    icon: (
      <path d="m12 4.5 2.3 4.7 5.2.8-3.8 3.6.9 5.2L12 16.4l-4.6 2.4.9-5.2-3.8-3.6 5.2-.8z" />
    ),
  },
  {
    id: "important",
    label: "Important",
    icon: <path d="M4.5 6h11l4 6-4 6h-11l4-6z" />,
  },
  {
    id: "sent",
    label: "Sent",
    icon: <path d="m4.5 12 15-7-5.5 15-2.5-6.5zM12 13.5l7.5-8.5" />,
  },
  {
    id: "drafts",
    label: "Drafts",
    icon: <path d="M5 19h4L19.5 8.5a2.1 2.1 0 0 0-3-3L6 16zM14.5 7.5l3 3" />,
  },
  {
    id: "spam",
    label: "Spam",
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4.5M12 15.5v.5" />
      </>
    ),
  },
  {
    id: "trash",
    label: "Trash",
    icon: (
      <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 10.5v5M13.5 10.5v5" />
    ),
  },
] as const;

export type FolderId = (typeof FOLDERS)[number]["id"];
type Account = { id: string; email: string };

type MailItem = {
  id: string;
  subject: string | null;
  from: { name: string | null; email: string | null };
  preview: string;
  lastMessageAt: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
};

const folderOf = (id: FolderId) => FOLDERS.find((f) => f.id === id)!;

export function Icon({
  children,
  className = "h-5 w-5",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  return d.toLocaleDateString(
    undefined,
    d.getFullYear() === now.getFullYear()
      ? { month: "short", day: "numeric" }
      : { dateStyle: "medium" },
  );
}

/** The folder picker, as a sheet over the bottom bar on phones and a popover on desktop. */
export function FolderMenu({
  current,
  onPick,
  onClose,
}: {
  current: FolderId;
  onPick: (f: FolderId) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-30"
      role="dialog"
      aria-modal
      aria-label="Folders"
    >
      <button
        aria-label="Close folders"
        onClick={onClose}
        className="absolute inset-0 bg-ink/20 backdrop-blur-[2px]"
      />
      <div className="absolute inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+6rem)] mx-auto max-w-xs animate-rise overflow-hidden rounded-[1.75rem] border border-zinc-200/80 bg-white/95 p-2 shadow-float backdrop-blur-xl sm:bottom-auto sm:top-24 dark:border-zinc-800 dark:bg-zinc-900/95">
        <ul role="menu">
          {FOLDERS.map((f, i) => {
            const active = f.id === current;
            return (
              <li
                key={f.id}
                className={
                  i === 5
                    ? "mt-1 border-t border-zinc-200/80 pt-1 dark:border-zinc-800"
                    : undefined
                }
              >
                <button
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => onPick(f.id)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-[0.9375rem] font-semibold transition-colors ${
                    active
                      ? "bg-cherry text-white"
                      : "text-ink hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Icon>{f.icon}</Icon>
                  {f.label}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** One Gmail folder as a list, newest first, loaded 20 at a time. */
export function MailView({
  folder,
  accounts,
  onPickFolder,
  onAuthError,
  initialAccountId,
}: {
  folder: FolderId;
  accounts: Account[];
  onPickFolder: () => void;
  onAuthError: (e: unknown) => void;
  /** D85: the account picked in the phone menu. */
  initialAccountId?: string | null;
}) {
  const [accountId, setAccountId] = useState<string | null>(
    initialAccountId ?? accounts[0]?.id ?? null,
  );
  const key = `${accountId}:${folder}`;
  const [page, setPage] = useState<{
    key: string;
    items: MailItem[];
    cursor: string | null;
  } | null>(null);
  // An error belongs to the folder it happened in, so switching folders clears it.
  const [error, setError] = useState<{ key: string; message: string } | null>(
    null,
  );
  const failed = error?.key === key ? error.message : null;
  const setFailed = (message: string | null) =>
    setError(message ? { key, message } : null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<MailItem | null>(null);

  const url = (cursor: string | null) =>
    `/api/mailbox?box=${folder}${accountId ? `&account=${accountId}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;

  // D81: when Gmail says it's busy, try again by itself a few times before showing an error.
  const [attempt, setAttempt] = useState({ key, n: 0 });
  const tries = attempt.key === key ? attempt.n : 0;
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    api<{ items: MailItem[]; nextCursor: string | null }>(url(null))
      .then((r) => {
        if (cancelled) return;
        setError(null);
        setPage({ key, items: r.items, cursor: r.nextCursor });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401)
          return onAuthError(err);
        if (
          err instanceof ApiError &&
          err.code === "gmail_rate_limited" &&
          tries < 3
        ) {
          timer = setTimeout(
            () => setAttempt({ key, n: tries + 1 }),
            Math.min(err.retryAfter ?? 5, 10) * 1000,
          );
          return;
        }
        setError({
          key,
          message:
            limitMessage(err) ??
            "Couldn't load this folder from Gmail. Check your connection and try again.",
        });
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- url() is derived from these
  }, [key, onAuthError, tries, reload]);

  const loadMore = async () => {
    if (!page?.cursor || more) return;
    setMore(true);
    try {
      const r = await api<{ items: MailItem[]; nextCursor: string | null }>(
        url(page.cursor),
      );
      setFailed(null);
      setPage((p) =>
        p && p.key === key
          ? {
              key,
              items: [
                ...p.items,
                ...r.items.filter((i) => !p.items.some((x) => x.id === i.id)),
              ],
              cursor: r.nextCursor,
            }
          : p,
      );
    } catch (err) {
      setFailed(limitMessage(err) ?? "Couldn't load more. Try again.");
    } finally {
      setMore(false);
    }
  };

  const closeThread = useCallback(() => setOpen(null), []);
  const items = page?.key === key ? page.items : null;
  const f = folderOf(folder);
  const showTo = folder === "sent" || folder === "drafts";

  return (
    <section aria-label={f.label} className="flex flex-col">
      <div className="mb-4 flex items-center justify-between gap-3">
        <button
          onClick={onPickFolder}
          className="group flex items-center gap-2 text-left"
          aria-haspopup="dialog"
        >
          <span className="text-[2rem] font-semibold leading-none tracking-[-0.045em]">
            {f.label}
          </span>
          <svg
            viewBox="0 0 24 24"
            className="mt-1 h-5 w-5 text-zinc-400 group-hover:text-ink dark:group-hover:text-white"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            aria-hidden
          >
            <path d="m7 10 5 5 5-5" />
          </svg>
        </button>
        {accounts.length > 1 && (
          <select
            aria-label="Gmail account"
            value={accountId ?? ""}
            onChange={(e) => setAccountId(e.target.value)}
            className="max-w-[45%] truncate rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium dark:border-zinc-800 dark:bg-zinc-950"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        )}
      </div>

      {failed && (
        <div
          role="alert"
          className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry"
        >
          <span>{failed}</span>
          {items === null && (
            <button
              onClick={() => {
                setError(null);
                setAttempt({ key, n: 0 });
                setReload((r) => r + 1);
              }}
              className="shrink-0 rounded-full bg-cherry px-3 py-1.5 text-xs font-bold text-white"
            >
              Try again
            </button>
          )}
        </div>
      )}
      {items === null && !failed && (
        <div className="space-y-2" aria-label="Loading folder">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="skeleton h-[4.5rem] rounded-2xl"
            />
          ))}
        </div>
      )}
      {items && items.length === 0 && (
        <p className="py-16 text-center text-zinc-500">Nothing in {f.label}.</p>
      )}
      {items && items.length > 0 && (
        <ul className="-mx-4 divide-y divide-zinc-200/80 overflow-hidden border-y border-zinc-200/80 bg-white sm:mx-0 sm:rounded-[1.75rem] sm:border dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-950">
          {items.map((m) => {
            const who = m.from.name ?? m.from.email ?? "(no sender)";
            return (
              <li key={m.id}>
                <button
                  onClick={() => setOpen(m)}
                  className="flex w-full gap-3 px-4 py-3.5 text-left hover:bg-zinc-50 sm:px-5 dark:hover:bg-zinc-900"
                >
                  <SenderAvatar
                    name={who}
                    email={m.from.email}
                    className="mt-0.5 h-10 w-10 bg-zinc-100 text-[0.9375rem] font-extrabold text-ink dark:bg-zinc-800 dark:text-white"
                    logoClassName="bg-white ring-1 ring-zinc-200 dark:ring-zinc-700"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate text-[0.9375rem] ${m.unread ? "font-extrabold" : "font-semibold"}`}
                      >
                        {showTo && (
                          <span className="font-normal text-zinc-500">
                            To:{" "}
                          </span>
                        )}
                        {who}
                        {m.messageCount > 1 && (
                          <span className="ml-1 font-normal text-zinc-500">
                            {m.messageCount}
                          </span>
                        )}
                      </span>
                      <span
                        className={`shrink-0 text-xs ${m.unread ? "font-bold text-cherry" : "text-zinc-500"}`}
                      >
                        {when(m.lastMessageAt)}
                      </span>
                    </span>
                    <span
                      className={`block truncate text-sm ${m.unread ? "font-semibold text-ink dark:text-zinc-100" : "text-zinc-700 dark:text-zinc-300"}`}
                    >
                      {m.starred && (
                        <span
                          className="mr-1 text-amber-500"
                          aria-label="Starred"
                        >
                          ★
                        </span>
                      )}
                      {m.subject || "(no subject)"}
                    </span>
                    <span className="line-clamp-2 text-sm text-zinc-500">
                      {m.preview}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {page?.key === key && page.cursor && (
        <button
          onClick={loadMore}
          disabled={more}
          className="btn-ghost mx-auto mt-4 px-5 py-2 text-sm"
        >
          {more ? "Loading…" : "Load more"}
        </button>
      )}

      {open && (
        <MailThreadView
          item={open}
          box={folder}
          accountId={accountId}
          onClose={closeThread}
          onAuthError={onAuthError}
        />
      )}
    </section>
  );
}

/** A folder thread, opened: the whole email as sent, read live from Gmail. */
function MailThreadView({
  item,
  box,
  accountId,
  onClose,
  onAuthError,
}: {
  item: MailItem;
  box: FolderId;
  accountId: string | null;
  onClose: () => void;
  onAuthError: (e: unknown) => void;
}) {
  const [thread, setThread] = useState<{
    subject: string | null;
    messages: ThreadMessage[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  // Read through refs so a parent re-render never refetches the email from Gmail.
  const handlers = useRef({ onClose, onAuthError });
  useEffect(() => {
    handlers.current = { onClose, onAuthError };
  }, [onClose, onAuthError]);

  useEffect(() => {
    let cancelled = false;
    api<{ subject: string | null; messages: ThreadMessage[] }>(
      `/api/mailbox/thread?id=${encodeURIComponent(item.id)}&box=${box}${accountId ? `&account=${accountId}` : ""}`,
    )
      .then((t) => !cancelled && setThread(t))
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401)
          handlers.current.onAuthError(err);
        else setFailed(true);
      });
    // Escape is handled by FullEmail (D116), so it plays the close animation.
    return () => {
      cancelled = true;
    };
  }, [item.id, box, accountId]);

  return (
    <FullEmail
      subject={thread?.subject ?? item.subject}
      messages={thread?.messages ?? null}
      failed={failed}
      onClose={onClose}
    />
  );
}

/** The opened-email screen: back bar, subject, then every message in full. */
export function FullEmail({
  subject,
  messages,
  failed,
  onClose,
  actions,
  onSwipeRight,
  onSwipeLeft,
  floating,
  children,
  meta,
  sender,
  bottomBar,
}: {
  /** D100: labels under the subject (priority, category, due date, messages). */
  meta?: React.ReactNode;
  /** D100: who it's from, for the small bar that shows once the subject scrolls away. */
  sender?: string;
  /** D100: the phones' action bar (Reply, To-do, Done) at the bottom. */
  bottomBar?: React.ReactNode;
  subject: string | null;
  messages: ThreadMessage[] | null;
  failed: boolean;
  onClose: () => void;
  /** Buttons at the right of the top bar (Reply). */
  actions?: React.ReactNode;
  /** Swipe right / left anywhere on the email (D64): Done and Later in the inbox. */
  onSwipeRight?: SwipeAction;
  onSwipeLeft?: SwipeAction;
  /** D78: a round button floating at the bottom right (the alien reply button). */
  floating?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const swipe = useSwipe({ onRight: onSwipeRight, onLeft: onSwipeLeft });
  // Pinch-zoomed in: sideways drags pan the page (swipes are off until zoomed back out).
  const zoomed = usePageZoomed();
  const swipes = Boolean(onSwipeRight || onSwipeLeft);
  // D100: once the subject has scrolled out of sight, it shows small in the top bar.
  const [past, setPast] = useState(false);
  // D115: the email grows out of the card on open and shrinks back however it is closed.
  const [closing, setClosing] = useState(false);
  const back = useCloseEmail(onClose, closing, setClosing);
  return (
    // D71: the whole email turns like a page when swiped, showing the inbox underneath.
    <div
      role="dialog"
      aria-modal
      aria-label="Email"
      className={`fixed inset-0 z-30 flex flex-col overflow-hidden bg-zinc-50 dark:bg-black ${closing ? "animate-email-close" : "animate-email-open"}`}
      style={swipes ? swipe.style : undefined}
    >
      {swipes && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-50"
          style={swipe.shade}
        />
      )}
      <header className="pt-safe border-b border-zinc-200/80 bg-white/90 px-2 backdrop-blur-xl sm:border-0 sm:bg-transparent sm:px-6 dark:border-zinc-800 dark:bg-zinc-950/90 sm:dark:bg-transparent">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 sm:mt-3 sm:h-auto sm:rounded-full sm:border sm:border-zinc-200/80 sm:bg-white/80 sm:p-2 sm:shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] sm:backdrop-blur-xl sm:dark:border-zinc-800/80 sm:dark:bg-zinc-950/75">
          <button
            onClick={back}
            className="flex items-center gap-1.5 px-3 py-2 text-[0.9375rem] font-semibold"
            aria-label="Back"
          >
            ← <span className="hidden sm:inline">Back</span>{" "}
            <span className="kbd ml-1 hidden sm:inline-flex">Esc</span>
          </button>
          {/* D100: once the subject has scrolled out of sight, it shows small here. */}
          <div aria-hidden={!past} className={`min-w-0 flex-1 transition-opacity duration-200 ${past ? "opacity-100" : "opacity-0"}`}>
            <p className="truncate text-sm font-semibold">{subject || "(no subject)"}</p>
            {sender && <p className="truncate text-xs text-zinc-500">{sender}</p>}
          </div>
          {actions && <div className="flex items-center gap-1">{actions}</div>}
        </div>
      </header>
      <div
        className={`flex-1 overflow-y-auto overscroll-contain ${swipes && !zoomed ? "touch-pan-y touch-pinch-zoom" : ""}`}
        onScroll={(e) => setPast(e.currentTarget.scrollTop > 72)}
        onPointerDown={
          swipes ? (e) => swipe.input.down(swipePoint(e)) : undefined
        }
        onPointerMove={
          swipes ? (e) => swipe.input.move(swipePoint(e)) : undefined
        }
        onPointerUp={swipes ? (e) => swipe.input.up(swipePoint(e)) : undefined}
        onPointerCancel={swipes ? () => swipe.input.cancel() : undefined}
      >
        <div className="mx-auto max-w-3xl px-4 pb-[calc(env(safe-area-inset-bottom)+2.5rem)] pt-5 sm:pt-8">
          <h1 className={`${meta ? "mb-3" : "mb-4"} text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[2.5rem]`}>
            {subject || "(no subject)"}
          </h1>
          {meta && <div className="mb-5">{meta}</div>}
          {messages === null && !failed && (
            <div aria-label="Loading email" className="-mx-4 space-y-3 bg-white p-6 sm:mx-0 sm:rounded-[1.75rem] dark:bg-zinc-950">
              {[92, 100, 84, 100, 68, 40].map((w, i) => (
                <div key={i} className="skeleton h-3 rounded-full" style={{ width: `${w}%` }} />
              ))}
            </div>
          )}
          {messages === null && failed && (
            <p className="p-8 text-center text-zinc-500">
              Could not load this email. Check your connection.
            </p>
          )}
          {messages && (
            <MessageList
              messages={messages}
              swipe={swipes ? swipe.input : undefined}
              fold
            />
          )}
          {children}
          {/* Room under the last line, so the floating button never covers it. */}
          {floating && <div aria-hidden className="h-16" />}
          {bottomBar && <div aria-hidden className="h-6 sm:hidden" />}
        </div>
      </div>
      {floating}
      {bottomBar}
    </div>
  );
}

/** A new email from scratch (D61). Nothing is sent until the user taps Send. */
const COMPOSE_HASH = "#compose";
/** Set while this screen takes back its own history step, so that step isn't read as "back". */
let composeOwnBack = false;

export function NewEmail({
  accounts,
  onClose,
  onSent,
  listen = false,
}: {
  accounts: Account[];
  onClose: () => void;
  onSent: (to: string) => void;
  listen?: boolean;
}) {
  const keyboard = useKeyboardInset();
  const [from, setFrom] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attach = useAttachments();
  const dirty = Boolean(to.trim() || subject.trim() || body.trim() || attach.files.length);
  // D68: talk and your words go into the message.
  const voice = useDictation({
    onText: (words) => setBody((b) => appendWords(b, words)),
    onAuthError: () => {},
  });
  // D79: opened from the floating alien, it starts listening straight away (tap the alien to stop).
  const startVoice = voice.start;
  useEffect(() => {
    if (listen) void startVoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);

  // D124: leaving is easy, as on Netflix or Spotify: the back arrow, the phone's back gesture or
  // Esc. With something typed, Evok asks first in its own sheet, and Esc there keeps editing.
  const [askDiscard, setAskDiscard] = useState(false);
  const live = useRef({ dirty, sending, onClose });
  useEffect(() => {
    live.current = { dirty, sending, onClose };
  });
  const close = () => {
    if (sending) return;
    if (askDiscard) return setAskDiscard(false);
    if (dirty) return setAskDiscard(true);
    onClose();
  };
  useEscape(close);
  useEffect(() => {
    // One step in the browser's history (#compose), so the back gesture closes this screen and not
    // the inbox under it.
    let mine = window.location.hash !== COMPOSE_HASH;
    if (mine) window.history.pushState(null, "", COMPOSE_HASH);
    const onPop = () => {
      if (composeOwnBack) {
        // An earlier mount took back its step after this one opened: add this one's own.
        composeOwnBack = false;
        if (window.location.hash !== COMPOSE_HASH) {
          window.history.pushState(null, "", COMPOSE_HASH);
          mine = true;
        }
        return;
      }
      if (window.location.hash === COMPOSE_HASH) return;
      const { dirty, sending, onClose } = live.current;
      if (sending || dirty) {
        // Stay: put the step back, and ask when there is a draft to lose.
        window.history.pushState(null, "", COMPOSE_HASH);
        mine = true;
        if (!sending) setAskDiscard(true);
        return;
      }
      mine = false;
      onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed with the arrow, after sending, or by Discard: take back the step this screen added.
      if (mine && window.location.hash === COMPOSE_HASH) {
        composeOwnBack = true;
        // With nothing listening, clear the flag once the step lands (as the email view does).
        const clear = () => {
          window.removeEventListener("popstate", clear);
          setTimeout(() => {
            composeOwnBack = false;
          }, 0);
        };
        window.addEventListener("popstate", clear);
        window.history.back();
      }
    };
  }, []);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await api(
        "/api/compose",
        sendInit(
          { to, cc: showCc ? cc : "", subject, body, accountId: from || null },
          attach.files,
        ),
      );
      onSent(to.split(/[,;]/)[0].trim());
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        limitMessage(err) ??
          (code === "invalid_to"
            ? "Check the To address: it should look like name@example.com. Separate several with commas."
            : code === "invalid_cc"
              ? "Check the Cc address."
              : code === "too_many_recipients"
                ? "That's more than 20 recipients."
                : FILE_ERRORS[code]
                  ? FILE_ERRORS[code]
                : code === "empty_message"
                  ? "Add a subject or a message."
                  : err instanceof ApiError &&
                      err.status >= 400 &&
                      err.status < 500
                    ? "Couldn't send. Nothing was sent; try again."
                    : "We couldn't confirm it was sent. Check Sent before trying again, so it isn't sent twice."),
      );
      setSending(false);
    }
  };

  const field =
    "w-full bg-transparent py-3 text-[0.9375rem] outline-none placeholder:text-zinc-400";
  return (
    <div
      role="dialog"
      aria-modal
      aria-label="New email"
      className="fixed inset-0 z-40 flex items-end justify-center sm:items-center"
      style={keyboard ? { paddingBottom: keyboard } : undefined}
    >
      <button
        aria-label="Close"
        onClick={close}
        className="absolute inset-0 hidden bg-ink/30 backdrop-blur-[2px] sm:block"
      />
      <div
        className="pt-safe pb-safe-3 relative flex h-[100dvh] w-full flex-col bg-paper sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[2rem] sm:pb-5 sm:pt-0 sm:shadow-float dark:bg-zinc-900"
        style={
          keyboard ? { height: `calc(100dvh - ${keyboard}px)` } : undefined
        }
      >
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3 sm:px-6 sm:pt-5">
          <button
            onClick={close}
            disabled={sending}
            aria-label="Back"
            title="Back"
            className="-ml-1 grid size-11 place-items-center rounded-full text-zinc-700 transition-colors hover:bg-zinc-200/70 active:scale-95 disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <h2 className="text-base font-bold">New email</h2>
          <button
            onClick={send}
            disabled={
              sending ||
              voice.recording ||
              voice.transcribing ||
              !to.trim() ||
              (!subject.trim() && !body.trim())
            }
            className="btn-cherry px-5 py-2 text-sm disabled:opacity-40"
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 sm:px-6">
          <div className="divide-y divide-zinc-200 border-b border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {accounts.length > 1 && (
              <label className="flex items-center gap-3 text-[0.9375rem]">
                <span className="w-12 shrink-0 text-zinc-500">From</span>
                <select
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className={`${field} appearance-none`}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.email}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <RecipientField
              label="To"
              value={to}
              onChange={setTo}
              autoFocus
              className={field}
              trailing={
                !showCc && (
                  <button
                    type="button"
                    onClick={() => setShowCc(true)}
                    className="shrink-0 text-sm font-medium text-zinc-500 hover:text-ink dark:hover:text-white"
                  >
                    Cc
                  </button>
                )
              }
            />
            {showCc && (
              <RecipientField
                label="Cc"
                value={cc}
                onChange={setCc}
                className={field}
              />
            )}
            <label className="flex items-center gap-3">
              <span className="sr-only">Subject</span>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                maxLength={300}
                className={`${field} font-semibold`}
              />
            </label>
          </div>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            aria-label="Message"
            placeholder="Write your email"
            maxLength={50000}
            className="min-h-[12rem] flex-1 resize-none bg-transparent py-3 text-[0.9375rem] leading-relaxed outline-none placeholder:text-zinc-400"
          />
          <AttachmentList
            files={attach.files}
            onRemove={attach.remove}
            disabled={sending}
          />
          {(error ?? attach.error ?? voice.error) && (
            <p
              role="alert"
              className="mb-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry"
            >
              {error ?? attach.error ?? voice.error}
            </p>
          )}
        </div>
        <div className="flex items-center justify-end gap-3 px-4 pt-2 sm:px-6">
          <AttachButton onPick={attach.add} disabled={sending} />
          <p
            aria-live="polite"
            className="min-w-0 flex-1 truncate text-right text-xs text-zinc-500"
          >
            {voice.recording ? (
              <span className="font-mono font-semibold tabular-nums text-cherry">
                {voice.clock}
              </span>
            ) : voice.transcribing ? (
              "Writing it down…"
            ) : (
              <span className="hidden sm:inline">
                Hold to talk, or tap to start and stop
              </span>
            )}
          </p>
          <TalkButton voice={voice} disabled={sending} />
        </div>
        {askDiscard && (
          <div className="absolute inset-0 z-10 flex items-end justify-center bg-ink/40 p-3 backdrop-blur-[2px] sm:items-center sm:rounded-[2rem]">
            <div role="alertdialog" aria-modal aria-labelledby="discard-title" className="pb-safe-3 w-full max-w-sm rounded-[1.75rem] bg-paper p-5 shadow-float dark:bg-zinc-900">
              <h3 id="discard-title" className="text-lg font-bold">Discard this email?</h3>
              <p className="mt-1 text-[0.9375rem] text-zinc-500">What you wrote won&apos;t be saved.</p>
              <div className="mt-5 flex flex-col gap-2">
                <button
                  autoFocus
                  onClick={() => {
                    setAskDiscard(false);
                    onClose();
                  }}
                  className="btn-cherry w-full py-3 text-[0.9375rem]"
                >
                  Discard
                </button>
                <button onClick={() => setAskDiscard(false)} className="w-full rounded-full py-3 text-[0.9375rem] font-semibold text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800">
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Push to talk (D68): hold the button and speak, let go and your words are written in.
 * A quick tap starts it instead, and a second tap stops it (easier with a mouse or the keyboard).
 */
function TalkButton({
  voice,
  disabled,
}: {
  voice: ReturnType<typeof useDictation>;
  disabled: boolean;
}) {
  const pressedAt = useRef(0);
  const holding = useRef(false);
  const busy = disabled || voice.transcribing;
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={voice.recording ? "Stop and write it in" : "Hold to talk"}
      aria-pressed={voice.recording}
      title="Hold to talk"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        pressedAt.current = Date.now();
        if (voice.recording) {
          holding.current = false;
          voice.stop();
          return;
        }
        holding.current = true;
        void voice.start();
      }}
      onPointerUp={() => {
        if (!holding.current) return;
        holding.current = false;
        // Held: let go to stop. A quick tap leaves it listening until the next tap.
        if (Date.now() - pressedAt.current >= 350) voice.stop();
      }}
      onPointerCancel={() => {
        if (holding.current) voice.stop();
        holding.current = false;
      }}
      onClick={(e) => {
        // Keyboard (Enter or Space): toggle.
        if (e.detail !== 0) return;
        if (voice.recording) voice.stop();
        else void voice.start();
      }}
      // D79: Evok's alien, as in the reply bubble: it listens, bounces with your voice and wiggles while writing.
      className={`relative grid h-14 w-14 shrink-0 touch-none select-none place-items-center rounded-full text-cherry transition-transform [-webkit-touch-callout:none] disabled:opacity-50 ${
        voice.recording ? "scale-115" : "hover:scale-110 active:scale-95"
      }`}
    >
      <Alien
        mood={
          voice.recording
            ? "listening"
            : voice.transcribing
              ? "thinking"
              : "idle"
        }
        level={
          voice.levels.length
            ? voice.levels.reduce((x, y) => x + y, 0) / voice.levels.length
            : 0
        }
        className={`h-11 w-11 ${voice.recording ? "alien-solo alien-solo-live" : "alien-solo"}`}
      />
    </button>
  );
}

const EMAIL_HASH = "#email";
/** Set while Evok itself steps back past an email's history entry, so that step doesn't close anything. */
let ownBack = false;

/**
 * D116: one way to close an open email, whichever way the person closes it: the Back button,
 * Escape, or the phone's back gesture (the email adds a history step, so Back no longer leaves
 * Evok). Each plays the shrink animation unless reduced motion is on.
 */
function useCloseEmail(onClose: () => void, closing: boolean, setClosing: (v: boolean) => void): () => void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const closingRef = useRef(closing);
  useEffect(() => {
    closingRef.current = closing;
  }, [closing]);
  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return closeRef.current();
    setClosing(true);
    setTimeout(() => closeRef.current(), 170);
  }, [setClosing]);

  useEffect(() => {
    // The step is marked in the address (#email): Next.js keeps its own data in each history
    // entry and folds a same-address step into the current one, so a plain step would be lost.
    let mine = window.location.hash !== EMAIL_HASH;
    if (mine) window.history.pushState(null, "", EMAIL_HASH);
    const onPop = () => {
      if (ownBack) {
        ownBack = false;
        // The email before this one took its step back after this one opened: add this one's own.
        if (window.location.hash !== EMAIL_HASH) {
          window.history.pushState(null, "", EMAIL_HASH);
          mine = true;
        }
        return;
      }
      if (window.location.hash !== EMAIL_HASH) close();
    };
    // Escape closes the email, but not while typing (a field handles its own Escape).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      close();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      // Closed some other way (a button, a swipe): take back the step this email added.
      if (mine && window.location.hash === EMAIL_HASH) {
        ownBack = true;
        // When no other email opens to hear this step back, nothing would clear the flag, and the
        // next email would ignore the person's first back gesture. Clear it once the step lands,
        // after any email that did open has seen it (listeners run first, then this timeout).
        const clear = () => {
          window.removeEventListener("popstate", clear);
          setTimeout(() => {
            ownBack = false;
          }, 0);
        };
        window.addEventListener("popstate", clear);
        window.history.back();
      }
    };
  }, [close]);
  return close;
}
