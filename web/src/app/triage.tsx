"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { LOW_PRIORITY_BELOW, UNRANKED_SCORE, type FeedItem, type FeedPage } from "@/lib/feed-types";
import type { ThreadDetail } from "@/server/threads";
import {
  ActionQueue,
  localStorageQueue,
  newClientActionId,
  sendResultFor,
  UNDO_WINDOW_MS,
  type QueuedAction,
} from "@/lib/action-queue";
import { formatSnooze } from "@/lib/snooze";
import { mergeFeed } from "@/lib/merge-feed";
import { groupLater } from "@/lib/later-groups";
import { api, ApiError, limitMessage } from "@/lib/api";
import { DeleteAccountDialog } from "./account-dialog";
import { SearchView, type SearchSourceItem } from "./search-view";
import { SettingsDialog } from "./settings-dialog";
import { disablePush } from "@/lib/push";
import { Composer } from "./composer";
import { ShortcutLegend, Wordmark } from "./onboarding";
import { Glow, Highlight } from "./landing";
import { FolderMenu, FullEmail, Icon, MailView, NewEmail, type FolderId } from "./mail";
import { MessageList } from "./email-view";
import { flickTracker, haptic, SWIPE_DISTANCE, swipeDirection, zoomedIn } from "@/lib/swipe";

export type Me = {
  user: { email: string; name: string | null; tonePreference?: string | null; notifyThreshold?: number | null; avatarUrl?: string | null };
  /** True when the server can store profile photos (D60). */
  photoUpload?: boolean;
  account: { backfillCompletedAt: string | null };
  /** Every connected Gmail account (M10). */
  accounts?: AccountInfo[];
  push?: { publicKey: string | null };
};

export type AccountInfo = { id: string; email: string; backfillCompletedAt: string | null };

/** True when more than one Gmail account is connected: cards then say which inbox they're from. */
const MultiAccount = createContext(false);

/** "work" from "work@company.com": short enough for a pill. */
function inboxLabel(email: string): string {
  const [local, domain] = email.split("@");
  return domain && !/^(gmail|googlemail)\.com$/i.test(domain) ? domain : local;
}

const FEED_CACHE = "evok:feed";
const LOCAL_KEYS = [FEED_CACHE, "evok:outbox"];

export { api, ApiError } from "@/lib/api";

export function clearLocalData() {
  for (const key of LOCAL_KEYS) localStorage.removeItem(key);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function senderName(item: Pick<FeedItem, "from">): string {
  return item.from.name ?? item.from.email ?? "Unknown sender";
}

type Toast = { id: string; text: string; items: FeedItem[]; clientActionId: string };

const byRank = (a: FeedItem, b: FeedItem) =>
  (b.rank?.score ?? UNRANKED_SCORE) - (a.rank?.score ?? UNRANKED_SCORE) || b.lastMessageAt.localeCompare(a.lastMessageAt);

const isLow = (i: FeedItem) => i.rank !== null && i.rank.score < LOW_PRIORITY_BELOW;

export function Triage({
  me,
  onSignOut,
  onError: onFatalError,
  onReauth,
  onDeleted,
}: {
  me: Me;
  onSignOut: () => void;
  onError: (e: unknown) => void;
  onDeleted: (googleRevoked: boolean) => void;
  onReauth: () => void;
}) {
  const [tab, setTab] = useState<Tab>("inbox");
  const [folder, setFolder] = useState<FolderId>("all");
  const [folderMenu, setFolderMenu] = useState(false);
  const [composing, setComposing] = useState(false);
  /** M9: at the low-priority pile the stack becomes one list; this shows the cards instead. */
  const [reviewLow, setReviewLow] = useState(false);
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [later, setLater] = useState<FeedItem[] | null>(null);
  const [openThread, setOpenThread] = useState<FeedItem | null>(null);
  const [replyTo, setReplyTo] = useState<FeedItem | null>(null);
  const [threadVersion, setThreadVersion] = useState(0);
  const [toastMessage, setToastMessageState] = useState<string | null>(null);
  const setToastMessage = useCallback((m: string) => {
    setToastMessageState(m);
    setTimeout(() => setToastMessageState((cur) => (cur === m ? null : cur)), 4000);
  }, []);
  // Limits (429) are worth a toast; everything else replaces the inbox with an error screen.
  const onError = useCallback(
    (e: unknown) => {
      const limited = limitMessage(e);
      if (limited) setToastMessage(limited);
      else onFatalError(e);
    },
    [onFatalError, setToastMessage],
  );
  const [deleting, setDeleting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [threshold, setThreshold] = useState<number | null>(me.user.notifyThreshold ?? null);
  const [tone, setTone] = useState<string | null>(me.user.tonePreference ?? null);
  const [avatar, setAvatar] = useState<string | null>(me.user.avatarUrl ?? null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [cleared, setCleared] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [threadCache] = useState(() => new Map<string, ThreadDetail>());
  // The first screen stores previews only (D57); once the full import is in, fetch threads again.
  const [cacheEpoch, setCacheEpoch] = useState(0);
  useEffect(() => {
    const onImported = () => {
      threadCache.clear();
      setCacheEpoch((e) => e + 1);
    };
    window.addEventListener("evok:imported", onImported);
    return () => window.removeEventListener("evok:imported", onImported);
  }, [threadCache]);
  // Threads snoozed on this device whose action may not have reached the server yet.
  const [localLater] = useState(() => new Map<string, FeedItem>());
  const loadingMore = useRef(false);

  // --- outbox ---------------------------------------------------------------
  const queue = useMemo(() => {
    if (typeof window === "undefined") return null;
    return new ActionQueue(
      localStorageQueue(),
      async (a: QueuedAction) =>
        sendResultFor(
          a.type === "bulk_done"
            ? await fetch("/api/actions/bulk", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ batchId: a.clientActionId, threadIds: a.threadIds ?? [] }),
              })
            : await fetch("/api/actions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ clientActionId: a.clientActionId, threadId: a.threadId, type: a.type, snoozeUntil: a.snoozeUntil }),
              }),
        ),
      Date.now,
      { onReauth },
    );
  }, [onReauth]);

  useEffect(() => {
    if (!queue) return;
    const tick = () => {
      if (navigator.onLine) void queue.flush().then(() => setPendingCount(queue.pending().length));
      else setPendingCount(queue.pending().length);
    };
    tick();
    const timer = setInterval(tick, 1000);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", tick);
    };
  }, [queue]);

  /** Threads with an unsent done/later action stay hidden even if the server still lists them. */
  const hiddenIds = useCallback(() => {
    const hidden = new Set<string>();
    for (const a of queue?.pending() ?? []) {
      if (a.type === "bulk_done") (a.threadIds ?? []).forEach((id) => hidden.add(id));
      else if (a.type === "undo") hidden.delete(a.threadId);
      else hidden.add(a.threadId);
    }
    return hidden;
  }, [queue]);

  // --- loading ----------------------------------------------------------------
  const prefetch = useCallback((list: FeedItem[]) => {
    for (const item of list.slice(0, 3)) {
      if (threadCache.has(item.id)) continue;
      api<ThreadDetail>(`/api/threads/${item.id}`)
        .then((t) => threadCache.set(item.id, t))
        .catch(() => {});
    }
  }, [threadCache]);

  const loadFeed = useCallback(
    async (after: string | null) => {
      try {
        const page = await api<FeedPage>(`/api/feed${after ? `?cursor=${encodeURIComponent(after)}` : ""}`);
        const hidden = hiddenIds();
        const fresh = page.items.filter((i) => !hidden.has(i.id));
        setItems((prev) => {
          const next = after && prev ? [...prev, ...fresh.filter((f) => !prev.some((p) => p.id === f.id))] : fresh;
          if (!after) localStorage.setItem(FEED_CACHE, JSON.stringify(next.slice(0, 50)));
          return next;
        });
        setCursor(page.nextCursor);
      } catch (err) {
        if (!navigator.onLine) return; // keep showing the cache
        onError(err);
      }
    },
    [hiddenIds, onError],
  );

  useEffect(() => {
    // Cached cards first (no spinner), then refresh from the server.
    try {
      const cached = JSON.parse(localStorage.getItem(FEED_CACHE) ?? "null") as FeedItem[] | null;
      const hidden = hiddenIds();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from the local cache once
      if (cached) setItems(cached.filter((i) => !hidden.has(i.id)));
    } catch {
      /* ignore a corrupt cache */
    }
    void loadFeed(null);
  }, [loadFeed, hiddenIds]);

  // Live updates: re-check the first page every 15 s and when the tab regains focus.
  useEffect(() => {
    const refresh = async () => {
      if (!navigator.onLine || document.visibilityState !== "visible") return;
      try {
        const page = await api<FeedPage>("/api/feed");
        const hidden = hiddenIds();
        const fresh = page.items.filter((i) => !hidden.has(i.id));
        setItems((prev) => (prev ? mergeFeed(prev, fresh, page.nextCursor === null) : fresh));
      } catch {
        /* try again on the next tick */
      }
    };
    const timer = setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [hiddenIds]);

  useEffect(() => {
    if (items) prefetch(items);
    if (items && cursor && items.length < 5 && !loadingMore.current) {
      loadingMore.current = true;
      void loadFeed(cursor).finally(() => (loadingMore.current = false));
    }
  }, [items, cursor, prefetch, loadFeed]);

  useEffect(() => {
    if (tab !== "later") return;
    api<{ items: FeedItem[] }>("/api/later")
      .then((r) => {
        const pending = queue?.pending() ?? [];
        const fromServer = r.items.filter((i) => !pending.some((a) => a.threadId === i.id && a.type !== "later"));
        const local = [...localLater.values()].filter((i) => !fromServer.some((s) => s.id === i.id));
        setLater([...fromServer, ...local]);
      })
      .catch((err) => (navigator.onLine ? onError(err) : undefined));
  }, [tab, queue, onError, localLater]);

  // --- actions ------------------------------------------------------------------
  const showToast = useCallback((t: Omit<Toast, "id">) => {
    const id = newClientActionId();
    setToast({ ...t, id });
    setTimeout(() => setToast((cur) => (cur?.id === id ? null : cur)), UNDO_WINDOW_MS);
  }, []);

  const removeFromInbox = (id: string) => setItems((prev) => prev?.filter((i) => i.id !== id) ?? prev);

  // A swipe lands after its fly-out (about 180ms); a key press or second swipe in that time must not
  // act on the same thread again. Undo and Move to inbox clear the mark.
  const acted = useRef(new Map<string, number>());
  const firstAction = (id: string) => {
    const now = Date.now();
    if (now - (acted.current.get(id) ?? 0) < 600) return false;
    acted.current.set(id, now);
    return true;
  };

  const markDone = useCallback(
    (item: FeedItem, label = "Done"): boolean => {
      if (!queue || !firstAction(item.id)) return false;
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "done" });
      removeFromInbox(item.id);
      setCleared((c) => c + 1);
      setOpenThread(null);
      showToast({ text: `${label} · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId });
      return true;
    },
    [queue, showToast],
  );

  /** Moves a thread to Later straight away, with no date: it stays there until moved back (D59). */
  const snooze = useCallback(
    (item: FeedItem): boolean => {
      if (!queue || !firstAction(item.id)) return false;
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "later" });
      removeFromInbox(item.id);
      setCleared((c) => c + 1);
      const snoozed = { ...item, snoozeUntil: null };
      localLater.set(item.id, snoozed);
      setLater((prev) => (prev ? [...prev.filter((i) => i.id !== item.id), snoozed] : prev));
      setOpenThread(null);
      showToast({ text: `Moved to Later · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId });
      return true;
    },
    [queue, showToast, localLater],
  );

  const moveToInbox = useCallback(
    (item: FeedItem) => {
      if (!queue) return;
      acted.current.delete(item.id);
      queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "undo" }, 0);
      localLater.delete(item.id);
      setLater((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
      setItems((prev) => (prev ? [{ ...item, snoozeUntil: null }, ...prev] : prev));
    },
    [queue, localLater],
  );

  const unsubscribed = useCallback((item: FeedItem) => markDone(item, "Unsubscribed"), [markDone]);

  const clearLowPriority = useCallback(() => {
    if (!queue || !items) return;
    const low = items.filter(isLow).slice(0, 100);
    if (low.length === 0) return;
    const batchId = newClientActionId();
    queue.enqueue({ clientActionId: batchId, threadId: `bulk:${batchId}`, type: "bulk_done", threadIds: low.map((i) => i.id) });
    const ids = new Set(low.map((i) => i.id));
    setItems((prev) => prev?.filter((i) => !ids.has(i.id)) ?? prev);
    setCleared((c) => c + low.length);
    showToast({ text: `Cleared ${low.length} low priority`, items: low, clientActionId: batchId });
  }, [queue, items, showToast]);

  const undo = useCallback(() => {
    if (!toast || !queue) return;
    for (const item of toast.items) acted.current.delete(item.id);
    // Not sent yet: just drop it. Already sent: send an undo for each thread.
    if (!queue.cancel(toast.clientActionId)) {
      for (const item of toast.items) queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "undo" }, 0);
    }
    const ids = new Set(toast.items.map((i) => i.id));
    setCleared((c) => Math.max(0, c - ids.size));
    for (const id of ids) localLater.delete(id);
    setLater((prev) => prev?.filter((i) => !ids.has(i.id)) ?? prev);
    setItems((prev) => {
      if (!prev) return prev;
      const rest = prev.filter((i) => !ids.has(i.id));
      // One card goes back on top; a bulk clear goes back to its ranked places.
      return toast.items.length === 1 ? [...toast.items, ...rest] : [...rest, ...toast.items].sort(byRank);
    });
    setToast(null);
  }, [toast, queue, localLater]);

  const correctRank = useCallback(
    async (item: FeedItem, score: number | null) => {
      try {
        const res = await api<{ score: number | null }>(`/api/threads/${item.id}/rank`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ score }),
        });
        const update = (i: FeedItem): FeedItem =>
          i.id !== item.id
            ? i
            : {
                ...i,
                rank: {
                  ...(i.rank ?? { category: "fyi", summary: null, dueDate: null, needsReply: false }),
                  score: res.score ?? i.rank?.score ?? 50,
                  corrected: res.score !== null,
                },
              };
        setItems((prev) => prev?.map(update) ?? prev);
        setOpenThread((cur) => (cur ? update(cur) : cur));
      } catch (err) {
        onError(err);
      }
    },
    [onError],
  );

  const lowCount = items?.filter(isLow).length ?? 0;
  const batchMode = !!items?.length && isLow(items[0]) && !reviewLow;

  // --- keyboard -----------------------------------------------------------------
  const top = items?.[0] ?? null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        setOpenThread(null);
        return;
      }
      if (e.key === "z" || e.key === "u") return void undo();
      if (replyTo || composing || tab !== "inbox") return;
      const current = openThread ?? top;
      if (!current) return;
      if (e.key === "ArrowRight" || e.key === "e") markDone(current);
      else if (e.key === "ArrowLeft" || e.key === "l") snooze(current);
      else if ((e.key === "Enter" || e.key === "o") && !openThread) setOpenThread(current);
      else if (e.key === "r") setReplyTo(current);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [top, openThread, replyTo, composing, tab, markDone, snooze, undo]);

  // Opens a thread from a search source or a notification: the feed's card if it is in the inbox.
  const openById = useCallback(
    (threadId: string, hint?: Pick<SearchSourceItem, "subject" | "from" | "sentAt">) => {
      const inFeed = items?.find((i) => i.id === threadId);
      setOpenThread(
        inFeed ?? {
          id: threadId,
          subject: hint?.subject ?? null,
          from: { name: hint?.from ?? null, email: null },
          preview: "",
          lastMessageAt: hint?.sentAt ?? new Date().toISOString(),
          messageCount: 1,
          unread: false,
          snoozeUntil: null,
          rank: null,
        },
      );
    },
    [items],
  );

  // A tapped notification opens the app at /?thread=<id>.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || items === null) return;
    deepLinked.current = true;
    const id = new URLSearchParams(window.location.search).get("thread");
    if (!id) return;
    window.history.replaceState(null, "", "/");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the notification's URL
    openById(id);
  }, [items, openById]);

  const signOut = async () => {
    await disablePush().catch(() => {});
    await queue?.flush();
    clearLocalData();
    onSignOut();
  };

  const remaining = items?.length ?? 0;
  const total = remaining + cleared;
  const initials = (me.user.name ?? me.user.email ?? "?").trim().charAt(0).toUpperCase() || "?";

  return (
    <MultiAccount.Provider value={(me.accounts?.length ?? 1) > 1}>
    <div className="landing relative isolate flex w-full flex-1 flex-col overflow-x-clip bg-zinc-50 dark:bg-black">
      <Glow />
      <header className="pt-safe sticky top-0 z-20 bg-zinc-50/90 px-4 backdrop-blur-xl sm:bg-transparent sm:px-6 sm:backdrop-blur-none dark:bg-black/90 sm:dark:bg-transparent">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 sm:mt-3 sm:h-auto sm:rounded-full sm:border sm:border-zinc-200/80 sm:bg-white/80 sm:py-2 sm:pl-5 sm:pr-2 sm:shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] sm:backdrop-blur-xl sm:dark:border-zinc-800/80 sm:dark:bg-zinc-950/75">
          <Wordmark className="text-[1.45rem]" />
          <nav className="mx-auto hidden rounded-full bg-zinc-100 p-1 text-sm sm:flex dark:bg-zinc-900" aria-label="Views">
            {(["inbox", "later", "mail", "search"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={`rounded-full px-4 py-1.5 font-medium capitalize transition-colors ${
                  tab === t ? "bg-ink text-white shadow-sm dark:bg-white dark:text-ink" : "text-zinc-600 hover:text-ink dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                {t === "inbox" ? (
                  <>
                    Inbox
                    {items && (
                      <span className={`ml-1.5 font-mono text-xs tabular-nums ${tab === "inbox" ? "text-white/60 dark:text-ink/50" : "text-zinc-500"}`}>
                        {items.length}
                        {cursor ? "+" : ""}
                      </span>
                    )}
                  </>
                ) : t === "later" ? (
                  "Later"
                ) : t === "mail" ? (
                  "Mail"
                ) : (
                  "Search"
                )}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <button onClick={() => setComposing(true)} className="btn-cherry hidden items-center gap-1.5 px-4 py-2 text-sm sm:inline-flex">
              <Icon className="h-4 w-4"><path d="M12 5v14M5 12h14" /></Icon>
              Compose
            </button>
            {tab === "inbox" && lowCount > 0 && !batchMode && (
              <button
                onClick={clearLowPriority}
                title="Mark every low-priority thread as done (you can undo)"
                className="rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-600 active:text-ink sm:hidden dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                Clear {lowCount} low
              </button>
            )}
            {pendingCount > 0 && (
              <span title="Actions waiting to reach Gmail" className="hidden items-center gap-1.5 sm:flex">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cherry" />
                Syncing {pendingCount}
              </span>
            )}
            <div className="relative">
              <button
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Account menu"
                aria-expanded={menuOpen}
                className="grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-cherry font-bold text-white ring-offset-2 ring-offset-white hover:ring-2 hover:ring-cherry/50 dark:ring-offset-zinc-950"
              >
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a private, per-user image behind the session
                  <img src={avatar} alt="" className="h-full w-full object-cover" onError={() => setAvatar(null)} />
                ) : (
                  initials
                )}
              </button>
              {menuOpen && (
                <>
                  <button aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div role="menu" className="surface absolute right-0 top-12 z-20 w-60 animate-rise overflow-hidden p-1.5 text-sm">
                    {me.user.email && <p className="truncate px-3 pb-2 pt-1.5 text-xs text-zinc-500">{me.user.email}</p>}
                    <button role="menuitem" onClick={() => { setMenuOpen(false); setSettingsOpen(true); }} className="w-full rounded-xl px-3 py-2 text-left text-ink hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800">
                      Settings
                    </button>
                    <button role="menuitem" onClick={() => { setMenuOpen(false); void signOut(); }} className="w-full rounded-xl px-3 py-2 text-left text-ink hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800">
                      Sign out on all devices
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-3 pb-[calc(env(safe-area-inset-bottom)+5.75rem)] pt-1 sm:px-6 sm:pb-12 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          {tab === "inbox" && items && items.length > 0 && (
            <div className="sticky top-28 animate-rise rounded-[2rem] border border-zinc-200/80 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
              <Pill>Today</Pill>
              <p className="mt-4 text-6xl font-semibold leading-none tracking-[-0.05em] tabular-nums">{cleared}</p>
              <p className="mt-1 text-sm text-zinc-500">cleared this session</p>
              <div className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
                <div className="h-full rounded-full bg-cherry transition-[width] duration-500" style={{ width: `${total ? (cleared / total) * 100 : 0}%` }} />
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                ~{Math.max(1, Math.ceil(remaining / 6))} min left at your pace
              </p>
            </div>
          )}
        </aside>

        <main className="flex min-w-0 flex-col">
          {tab === "inbox" ? (
            items === null ? (
              <CardSkeleton />
            ) : items.length === 0 && !cursor ? (
              <InboxClear cleared={cleared} />
            ) : (
              <>
                <div className="mb-5 hidden items-center justify-between sm:flex">
                  <p className="text-sm text-zinc-500">
                    <span className="font-medium text-ink dark:text-zinc-100">{remaining}{cursor ? "+" : ""}</span> to go
                    {lowCount > 0 && <span className="text-zinc-400"> · {lowCount} low priority</span>}
                  </p>
                  {lowCount > 0 && !batchMode && (
                    <button
                      onClick={clearLowPriority}
                      className="rounded-full border border-zinc-200/80 bg-white px-3.5 py-1.5 text-sm font-medium text-zinc-600 hover:border-ink hover:text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-400 dark:hover:text-zinc-100"
                      title="Mark every low-priority thread as done (you can undo)"
                    >
                      Clear low priority
                    </button>
                  )}
                </div>
                {batchMode ? (
                  <LowPriorityBatch
                    items={items.filter(isLow)}
                    onClearAll={clearLowPriority}
                    onUnsubscribed={unsubscribed}
                    onOpen={setOpenThread}
                    onReview={() => setReviewLow(true)}
                    onError={onError}
                  />
                ) : (
                  <CardStack items={items} cache={threadCache} epoch={cacheEpoch} onDone={markDone} onLater={snooze} onOpen={setOpenThread} onError={onError} />
                )}
              </>
            )
          ) : tab === "later" ? (
            <LaterList items={later} onOpen={setOpenThread} onMoveToInbox={moveToInbox} />
          ) : tab === "mail" ? (
            <MailView folder={folder} accounts={me.accounts ?? []} onPickFolder={() => setFolderMenu(true)} onAuthError={onError} />
          ) : (
            <SearchView onOpen={(src) => openById(src.threadId, src)} onAuthError={onError} />
          )}
        </main>

        <aside className="hidden lg:block">
          {tab === "inbox" && items && items.length > 1 && !batchMode && (
            <div className="sticky top-28 animate-rise rounded-[2rem] border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="mb-2 px-2 pt-1"><Pill>Up next</Pill></div>
              <ol className="space-y-1">
                {items.slice(1, 7).map((i) => (
                  <li key={i.id}>
                    <button onClick={() => setOpenThread(i)} className="group flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900">
                      <PriorityDot item={i} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{senderName(i)}</span>
                        <span className="block truncate text-xs text-zinc-500 group-hover:text-zinc-600">{i.subject ?? "(no subject)"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              {items.length > 7 && <p className="mt-2 px-2 text-xs text-zinc-400">+ {items.length - 7} more</p>}
            </div>
          )}
        </aside>
      </div>

      <TabBar
        tab={tab}
        onTab={(t) => {
          // Mail again opens the folder list, like a mail app's mailbox switcher.
          if (t === "mail" && tab === "mail") setFolderMenu(true);
          setTab(t);
        }}
        onCompose={() => setComposing(true)}
        inboxCount={items?.length ?? null}
        more={!!cursor}
        laterCount={later?.length ?? 0}
      />
      {folderMenu && (
        <FolderMenu
          current={folder}
          onClose={() => setFolderMenu(false)}
          onPick={(f) => {
            setFolder(f);
            setTab("mail");
            setFolderMenu(false);
          }}
        />
      )}
      {composing && (
        <NewEmail
          accounts={me.accounts ?? []}
          onClose={() => setComposing(false)}
          onSent={(to) => {
            setComposing(false);
            setToastMessage(to ? `Sent to ${to}` : "Sent");
          }}
        />
      )}

      {openThread && (
        <ThreadView
          key={`${openThread.id}:${threadVersion}`}
          item={openThread}
          cache={threadCache}
          inInbox={tab === "inbox" && !!items?.some((i) => i.id === openThread.id)}
          onClose={() => setOpenThread(null)}
          onDone={() => markDone(openThread)}
          onLater={() => snooze(openThread)}
          onRank={(score) => void correctRank(openThread, score)}
          onReply={() => setReplyTo(openThread)}
          onError={onError}
        />
      )}
      {replyTo && (
        <Composer
          threadId={replyTo.id}
          subject={replyTo.subject}
          initialTone={tone}
          onToneSaved={setTone}
          onClose={() => setReplyTo(null)}
          onAuthError={onError}
          onSent={(done) => {
            const item = replyTo;
            setReplyTo(null);
            threadCache.delete(item.id);
            if (done && tab === "inbox") markDone(item, "Sent and done");
            else {
              setThreadVersion((v) => v + 1);
              setToastMessage(`Reply sent to ${senderName(item)}`);
            }
          }}
        />
      )}
      {toastMessage && !toast && (
        <div role="status" className={`fixed inset-x-0 z-50 flex justify-center px-4 ${openThread ? "bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] sm:bottom-24" : "bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] sm:bottom-6"}`}>
          <div className="animate-rise rounded-full bg-ink px-5 py-3 text-sm text-paper shadow-float dark:bg-zinc-100 dark:text-ink">{toastMessage}</div>
        </div>
      )}
      {settingsOpen && (
        <SettingsDialog
          tone={tone}
          threshold={threshold}
          pushKey={me.push?.publicKey ?? null}
          accounts={me.accounts ?? []}
          avatar={me.photoUpload ? { url: avatar, initial: initials } : null}
          onAvatar={setAvatar}
          onTone={setTone}
          onThreshold={setThreshold}
          onDeleteAccount={() => {
            setSettingsOpen(false);
            setDeleting(true);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {deleting && (
        <DeleteAccountDialog
          email={me.user.email}
          onClose={() => setDeleting(false)}
          onDeleted={(revoked) => {
            queue?.clear();
            clearLocalData();
            onDeleted(revoked);
          }}
        />
      )}
      {toast && (
        <div role="status" className={`fixed inset-x-0 z-50 flex justify-center px-4 ${openThread ? "bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] sm:bottom-24" : "bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] sm:bottom-6"}`}>
          <div key={toast.id} className="flex animate-rise items-center gap-3 rounded-full bg-ink py-2 pl-5 pr-2 text-sm text-paper shadow-float dark:bg-zinc-100 dark:text-ink">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cherry" />
            <span className="max-w-[16rem] truncate">{toast.text}</span>
            <button onClick={undo} className="rounded-full bg-cherry px-3.5 py-1.5 font-medium text-white hover:brightness-95">
              Undo <span className="ml-1 hidden font-mono text-[11px] opacity-60 sm:inline">Z</span>
            </button>
          </div>
        </div>
      )}
    </div>
    </MultiAccount.Provider>
  );
}

/** Small rounded label with a cherry dot, as on the landing page. */
function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-zinc-200/80 bg-zinc-50 px-3 py-1 text-xs font-semibold text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
      <span className="h-1.5 w-1.5 rounded-full bg-cherry" />
      {children}
    </span>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-24 text-center">{children}</div>;
}

function CardSkeleton() {
  return (
    <div aria-label="Loading inbox" className={`surface overflow-hidden p-7 ${CARD_HEIGHT}`}>
      {[40, 85, 70, 100, 92].map((w, i) => (
        <div
          key={i}
          className={`mb-4 animate-shimmer rounded-full bg-[linear-gradient(90deg,var(--color-zinc-100),var(--color-zinc-200),var(--color-zinc-100))] bg-[length:200%_100%] dark:opacity-20 ${i === 1 ? "h-7" : "h-3"}`}
          style={{ width: `${w}%`, marginTop: i === 1 ? 28 : undefined }}
        />
      ))}
    </div>
  );
}

function InboxClear({ cleared }: { cleared: number }) {
  return (
    <div className="flex flex-1 animate-rise flex-col items-center justify-center py-20 text-center">
      <div aria-hidden className="mb-8 grid h-24 w-24 place-items-center rounded-full bg-cherry text-white shadow-[0_20px_40px_-12px_rgb(210_4_45/0.6)]">
        <svg viewBox="0 0 24 24" className="h-11 w-11" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      </div>
      <p className="text-5xl font-semibold leading-[1.04] tracking-[-0.045em] sm:text-6xl">
        Inbox <Highlight>zero</Highlight>
      </p>
      <p className="mt-5 max-w-sm text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">
        {cleared > 0 ? `${cleared} cleared this session. ` : ""}Nothing left to triage from the last 30 days. New mail lands here as it arrives.
      </p>
    </div>
  );
}

function PriorityDot({ item }: { item: FeedItem }) {
  const score = item.rank?.score;
  const cls = score === undefined ? "bg-zinc-300 dark:bg-zinc-700" : score >= 70 ? "bg-cherry" : score >= LOW_PRIORITY_BELOW ? "bg-ink dark:bg-zinc-300" : "bg-zinc-300 dark:bg-zinc-700";
  return <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-zinc-100 text-[15px] font-extrabold text-ink dark:bg-zinc-800 dark:text-white">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

// --- card stack -------------------------------------------------------------------

const SWIPE_THRESHOLD = SWIPE_DISTANCE;
/** Phones: the whole screen between the Evok bar and the tab bar (D62). */
const CARD_HEIGHT = "h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-9.5rem)] min-h-[26rem] sm:h-[40rem]";

/** Up to two initials: "Priya Natarajan" → "PN", "stripe" → "S". */
function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[words.length - 1]] : words).map((w) => w.charAt(0).toUpperCase());
  return letters.join("") || "?";
}

/**
 * The card's "photo": a deep gradient picked from the sender's address, so each sender keeps the
 * same colour. High-priority mail always gets Evok cherry.
 */
function coverOf(item: FeedItem): string {
  if ((item.rank?.score ?? 0) >= 70) return "linear-gradient(160deg, #e3173f 0%, #a10022 45%, #3d000d 100%)";
  const key = (item.from?.email ?? item.from?.name ?? "").toLowerCase();
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(160deg, hsl(${hue} 34% 34%) 0%, hsl(${(hue + 28) % 360} 38% 20%) 50%, hsl(${(hue + 40) % 360} 30% 9%) 100%)`;
}

function CardStack({
  items,
  cache,
  epoch,
  onDone,
  onLater,
  onOpen,
  onError,
}: {
  items: FeedItem[];
  cache: Map<string, ThreadDetail>;
  epoch: number;
  onDone: (i: FeedItem) => boolean | void;
  onLater: (i: FeedItem) => boolean | void;
  onOpen: (i: FeedItem) => void;
  onError: (e: unknown) => void;
}) {
  const visible = items.slice(0, 3);
  return (
    <div className="flex flex-1 flex-col items-center">
      <div className={`relative w-full ${CARD_HEIGHT}`}>
        {visible
          .map((item, depth) => ({ item, depth }))
          .reverse()
          .map(({ item, depth }) =>
            depth === 0 ? (
              <SwipeCard key={item.id} item={item} cache={cache} epoch={epoch} onDone={onDone} onLater={onLater} onOpen={onOpen} onError={onError} />
            ) : (
              <div
                key={item.id}
                aria-hidden
                className="absolute inset-0 overflow-hidden rounded-[1.75rem] shadow-card transition-[transform,opacity] duration-300"
                style={{ backgroundImage: coverOf(item), transform: `scale(${1 - depth * 0.04})`, opacity: 1 - depth * 0.3 }}
              >
                <div className="absolute inset-0 bg-black/25" />
              </div>
            ),
          )}
      </div>
      <ShortcutLegend className="mt-6" />
    </div>
  );
}

function SwipeCard({
  item,
  cache,
  epoch,
  onDone,
  onLater,
  onOpen,
  onError,
}: {
  item: FeedItem;
  cache: Map<string, ThreadDetail>;
  epoch: number;
  onDone: (i: FeedItem) => boolean | void;
  onLater: (i: FeedItem) => boolean | void;
  onOpen: (i: FeedItem) => void;
  onError: (e: unknown) => void;
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  // Pointers that are down (id → last event time), to spot a second finger; stale ones expire.
  const down = useRef(new Map<number, number>());
  // The latest offset, read on release: the `dx` state may lag a quick flick by a render.
  const offset = useRef(0);
  // Recent drag speed, so a quick flick counts as a swipe even when it's short.
  const [flick] = useState(flickTracker);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => boolean | void) | null>(null);
  // If the card goes mid-fly-out (a tab change, Undo of an earlier card), still do what was swiped.
  useEffect(
    () => () => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
      const go = pending.current;
      pending.current = null;
      go?.();
    },
    [],
  );
  const moved = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const emailTop = useRef<HTMLDivElement>(null);

  // The full email, below the cover: scroll down inside the card to read it (D62).
  const [thread, setThread] = useState<ThreadDetail | null>(() => cache.get(item.id) ?? null);
  const [failed, setFailed] = useState(false);
  // Which cache epoch `thread` belongs to; a newer epoch means the full email may have arrived.
  const loaded = useRef(thread ? epoch : -1);
  useEffect(() => {
    if (loaded.current === epoch) return;
    let cancelled = false;
    api<ThreadDetail>(`/api/threads/${item.id}`)
      .then((t) => {
        cache.set(item.id, t);
        if (cancelled) return;
        loaded.current = epoch;
        setFailed(false);
        setThread(t);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onError(err);
        else setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [item.id, cache, epoch, onError]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (leaving) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // With a mouse, a drag on plain email text selects it; the cover, an HTML email (which can't be
    // selected on the card) and the arrow keys still work.
    const target = e.target as Element;
    if (e.pointerType === "mouse" && emailTop.current?.contains(target) && !target.closest?.("[data-email-frame]")) return;
    // A second finger (a pinch) ends the drag instead of joining it; a pinch-zoomed page pans.
    for (const [id, t] of down.current) if (e.timeStamp - t > 1200) down.current.delete(id);
    down.current.set(e.pointerId, e.timeStamp);
    if (down.current.size > 1 || zoomedIn()) {
      start.current = null;
      setDragging(false);
      setDx(0);
      return;
    }
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    offset.current = 0;
    flick.start(e.clientX, e.timeStamp);
    moved.current = false;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (down.current.has(e.pointerId)) down.current.set(e.pointerId, e.timeStamp);
    if (leaving || !start.current || e.pointerId !== start.current.id) return;
    const d = e.clientX - start.current.x;
    const v = e.clientY - start.current.y;
    if (!dragging) {
      // Mostly vertical: let the card scroll. Mostly sideways: it's a swipe.
      if (Math.abs(v) > 8 && Math.abs(v) > Math.abs(d)) {
        start.current = null;
        return;
      }
      if (Math.abs(d) < 8) return;
      setDragging(true);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
    moved.current = true;
    flick.move(e.clientX, e.timeStamp);
    offset.current = d;
    setDx(d);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    down.current.delete(e.pointerId);
    if (leaving || !start.current || e.pointerId !== start.current.id) return;
    start.current = null;
    setDragging(false);
    // Far enough, or a quick flick that was still moving when the finger lifted.
    const dir = swipeDirection(offset.current, flick.speed(e.timeStamp));
    if (dir === 0) return setDx(0);
    haptic();
    setLeaving(true);
    setDx(dir * window.innerWidth);
    const go = () => (dir === 1 ? onDone(item) : onLater(item));
    pending.current = go;
    leaveTimer.current = setTimeout(() => {
      pending.current = null;
      // Declined (already acted on): bring the card back rather than leave it off-screen.
      if (go() === false) {
        setLeaving(false);
        setDx(0);
      }
    }, 180);
  };

  const readEmail = () => emailTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const progress = Math.min(Math.abs(dx) / SWIPE_THRESHOLD, 1);
  const name = senderName(item);
  const segments = Math.min(Math.max(item.messageCount, 1), 8);
  return (
    <article
      tabIndex={0}
      aria-label={`${name}: ${item.subject ?? "no subject"}. Scroll down to read the full email. Swipe right for done, left for later.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        down.current.clear();
        if (leaving) return;
        start.current = null;
        setDragging(false);
        setDx(0);
      }}
      className="absolute inset-0 animate-rise touch-pan-y select-none overflow-hidden rounded-[1.75rem] bg-white text-white shadow-[0_30px_60px_-24px_rgb(10_10_11/0.55)] outline-none ring-1 ring-black/5 focus-visible:ring-4 focus-visible:ring-cherry/50 dark:bg-zinc-950 dark:shadow-[0_30px_60px_-24px_rgb(0_0_0/0.9)] dark:ring-white/10"
      style={{
        transform: `translateX(${dx}px) rotate(${dx / 24}deg)`,
        transition: dragging && !leaving ? "none" : "transform 200ms cubic-bezier(0.2,0.8,0.2,1)",
      }}
    >
      {/* Swipe tint and stamps stay put while the card scrolls */}
      <div aria-hidden className={`pointer-events-none absolute inset-0 z-10 ${dx >= 0 ? "bg-cherry" : "bg-white"}`} style={{ opacity: progress * (dx >= 0 ? 0.28 : 0.12) }} />
      <div
        aria-hidden
        className="pointer-events-none absolute left-6 top-24 z-20 rounded-xl border-[5px] border-white bg-cherry/20 px-3 py-0.5 text-4xl font-black uppercase tracking-[-0.03em] text-white"
        style={{ opacity: dx > 0 ? progress : 0, transform: `rotate(-16deg) scale(${0.85 + progress * 0.15})` }}
      >
        Done
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute right-6 top-24 z-20 rounded-xl border-[5px] border-white bg-black/20 px-3 py-0.5 text-4xl font-black uppercase tracking-[-0.03em] text-white"
        style={{ opacity: dx < 0 ? progress : 0, transform: `rotate(16deg) scale(${0.85 + progress * 0.15})` }}
      >
        Later
      </div>

      <div ref={scroller} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 40)} className="h-full touch-pan-y overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none]">
        {/* The cover: sender, subject and Evok's summary, like a profile photo */}
        <div className="relative flex h-full min-h-[22rem] flex-col overflow-hidden" style={{ backgroundImage: coverOf(item) }}>
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_55%_at_50%_28%,rgb(255_255_255/0.16),transparent_70%)]" />
          <div aria-hidden className="pointer-events-none absolute -right-6 -top-10 select-none text-[13rem] font-black leading-none tracking-[-0.08em] text-white/[0.06]">
            {initials(name)}
          </div>

          {/* One bar per message in the thread, newest lit */}
          <div aria-hidden className="relative flex gap-1 px-3 pt-3">
            {Array.from({ length: segments }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i === segments - 1 ? "bg-white" : "bg-white/35"}`} />
            ))}
          </div>
          <div className="relative flex items-center justify-between px-5 pt-3 text-sm font-semibold text-white/85">
            <span className="flex items-center gap-2">
              {item.unread && <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-cherry">New</span>}
              {item.messageCount > 1 && <span>{item.messageCount} messages</span>}
            </span>
            <span>{formatDate(item.lastMessageAt)}</span>
          </div>

          <button onClick={() => !moved.current && readEmail()} aria-label="Read the full email" className="relative flex flex-1 items-start justify-center pt-[8%]">
            <span
              aria-hidden
              className="grid h-28 w-28 place-items-center rounded-full bg-white/12 text-[2.6rem] font-black tracking-[-0.04em] shadow-[0_20px_50px_-15px_rgb(0_0_0/0.55)] ring-[6px] ring-white/20 backdrop-blur-sm sm:h-32 sm:w-32 sm:text-5xl"
            >
              {initials(name)}
            </span>
          </button>

          {/* Name, subject and summary on a dark fade; room below for the floating buttons */}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-5 pb-6 pt-24">
            <RankBadges item={item} onDark />
            <div className="mt-3 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[1.85rem] font-extrabold leading-tight tracking-[-0.035em]">{name}</p>
                <h2 className="mt-1 line-clamp-2 text-lg font-semibold leading-snug text-white/95">{item.subject ?? "(no subject)"}</h2>
              </div>
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(item);
                }}
                aria-label="Open email"
                title="Open (↵)"
                className="mb-1 grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-ink shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 20 20 4M9 4h11v11" />
                </svg>
              </button>
            </div>
            <p className="mt-2 line-clamp-3 text-[15px] leading-snug text-white/75">{item.rank?.summary || item.preview || "No preview available."}</p>
            <button
              onPointerDown={(e) => e.stopPropagation()}
              onClick={readEmail}
              className={`mt-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-white/70 transition-opacity ${scrolled ? "opacity-0" : "opacity-100"}`}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 animate-bounce" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
              Scroll for the full email
            </button>
          </div>
        </div>

        {/* The exact email, as sent */}
        <div ref={emailTop} className={`relative bg-white pb-6 text-ink dark:bg-zinc-950 dark:text-zinc-100 ${dragging ? "select-none" : "select-text"}`}>
          <div>
            {thread ? (
              <MessageList messages={thread.messages} still />
            ) : failed ? (
              <p className="px-4 py-10 text-center text-sm text-zinc-500">Couldn&apos;t load the full email. Check your connection.</p>
            ) : (
              <div className="mx-4 h-40 animate-pulse rounded-2xl bg-zinc-100 dark:bg-zinc-900" />
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

const CATEGORY_LABEL = { action: "Action", reply: "Reply", fyi: "FYI", promo: "Promo" } as const;

export function priorityOf(score: number): { label: string; className: string } {
  if (score >= 70) return { label: "High", className: "bg-cherry/12 text-cherry-deep dark:bg-cherry/20 dark:text-cherry" };
  if (score >= LOW_PRIORITY_BELOW) return { label: "Normal", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" };
  return { label: "Low", className: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" };
}

function formatDue(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

const chip = "rounded-full border px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide";

function RankBadges({ item, onDark = false }: { item: FeedItem; onDark?: boolean }) {
  const r = item.rank;
  const multi = useContext(MultiAccount);
  const plain = onDark ? "border-white/20 bg-white/10 text-white" : "border-transparent bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300";
  if (!r) return <p className={`relative w-fit ${chip} ${plain} ${onDark ? "mt-4" : ""}`}>Ranking…</p>;
  const p = priorityOf(r.score);
  return (
    <div className={`relative flex flex-wrap items-center gap-1.5 ${onDark ? "mt-4" : ""}`}>
      <span className={`${chip} ${p.label === "High" ? "border-cherry bg-cherry text-white" : plain}`}>
        {p.label} priority
        {r.corrected ? " · by you" : ""}
      </span>
      {r.category !== "fyi" && <span className={`${chip} ${plain}`}>{CATEGORY_LABEL[r.category]}</span>}
      {r.needsReply && <span className={`${chip} ${plain}`}>Needs reply</span>}
      {r.dueDate && <span className={`${chip} ${onDark ? "border-white bg-white text-ink" : "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink"}`}>Due {formatDue(r.dueDate)}</span>}
      {multi && item.account && (
        <span title={item.account} className={`${chip} ${plain} max-w-[12rem] truncate`}>
          ✉ {inboxLabel(item.account)}
        </span>
      )}
    </div>
  );
}

// --- later list -------------------------------------------------------------------

function LaterList({
  items,
  onOpen,
  onMoveToInbox,
}: {
  items: FeedItem[] | null;
  onOpen: (i: FeedItem) => void;
  onMoveToInbox: (i: FeedItem) => void;
}) {
  const [now] = useState(() => new Date());
  const groups = useMemo(() => (items ? groupLater(items, now) : []), [items, now]);
  if (items === null) return <Centered>Loading…</Centered>;
  if (items.length === 0)
    return (
      <Centered>
        <p className="text-5xl font-semibold leading-[1.04] tracking-[-0.045em]">
          Nothing <Highlight>waiting</Highlight>
        </p>
        <p className="mt-2 max-w-sm text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">Swipe left on a card and it waits here until you move it back to your inbox.</p>
      </Centered>
    );
  return (
    <div className="mb-8 animate-rise space-y-8">
      <div className="flex items-end justify-between">
        <h1 className="text-5xl font-semibold leading-none tracking-[-0.045em]">Later</h1>
        <p className="text-sm text-zinc-500">
          <span className="font-bold text-ink dark:text-white">{items.length}</span> snoozed
        </p>
      </div>
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`later-${g.id}`}>
          <div className="mb-3 flex items-center gap-2">
            <span
              aria-hidden
              className={`h-2 w-2 rounded-full ${g.id === "overdue" || g.id === "today" ? "bg-cherry" : g.id === "follow_up" ? "bg-ink dark:bg-white" : "bg-zinc-300 dark:bg-zinc-600"}`}
            />
            <h2 id={`later-${g.id}`} className="eyebrow text-ink dark:text-white">
              {g.title}
            </h2>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-bold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{g.items.length}</span>
            <span className="ml-auto hidden text-xs text-zinc-400 sm:inline">{g.hint}</span>
          </div>
          <ul className={`panel divide-y divide-zinc-200/80 overflow-hidden dark:divide-zinc-800 ${g.id === "overdue" ? "border-cherry/50 ring-2 ring-cherry/20" : ""}`}>
            {g.items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-5 py-4 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900">
                <Avatar name={senderName(item)} />
                <button onClick={() => onOpen(item)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate font-bold">{senderName(item)}</span>
                  <span className="block truncate text-sm text-zinc-600 dark:text-zinc-400">{item.subject ?? "(no subject)"}</span>
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {item.rank?.dueDate && (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          g.id === "overdue" || g.id === "today" ? "bg-cherry text-white" : "bg-ink text-white dark:bg-white dark:text-ink"
                        }`}
                      >
                        {g.id === "overdue" ? "Was due" : "Due"} {formatDue(item.rank.dueDate)}
                      </span>
                    )}
                    {g.id === "follow_up" && (
                      <span className="rounded-full border border-zinc-300 px-2.5 py-0.5 text-[11px] font-bold text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
                        Replied {formatDate(item.lastMessageAt)} · no answer
                      </span>
                    )}
                    {item.snoozeUntil && (
                      <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-bold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        Back {formatSnooze(new Date(item.snoozeUntil))}
                      </span>
                    )}
                  </span>
                </button>
                <button onClick={() => onMoveToInbox(item)} className="btn-ghost shrink-0 px-4 py-1.5">
                  <span className="hidden sm:inline">Move to inbox</span>
                  <span className="sm:hidden">Inbox</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// --- thread view ------------------------------------------------------------------

function ThreadView({
  item,
  cache,
  inInbox,
  onClose,
  onDone,
  onLater,
  onRank,
  onReply,
  onError,
}: {
  item: FeedItem;
  cache: Map<string, ThreadDetail>;
  inInbox: boolean;
  onClose: () => void;
  onDone: () => boolean | void;
  onLater: () => boolean | void;
  onRank: (score: number | null) => void;
  onReply: () => void;
  onError: (e: unknown) => void;
}) {
  const [thread, setThread] = useState<ThreadDetail | null>(() => cache.get(item.id) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<ThreadDetail>(`/api/threads/${item.id}`)
      .then((t) => {
        cache.set(item.id, t);
        if (!cancelled) setThread(t);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onError(err);
        else setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [item.id, cache, onError]);

  return (
    <FullEmail
      subject={thread?.subject ?? item.subject}
      messages={thread?.messages ?? null}
      failed={failed}
      onClose={onClose}
      // Swipe the opened email like the card (D64): right Done, left Later. Reply sits in the top bar.
      onSwipeRight={inInbox ? onDone : undefined}
      onSwipeLeft={inInbox ? onLater : undefined}
      actions={
        <>
        <button onClick={onReply} aria-label="Reply" title="Reply (R)" className="flex items-center gap-1.5 rounded-full px-3 py-2 text-[15px] font-semibold text-sky-600 hover:bg-zinc-100 dark:text-sky-400 dark:hover:bg-zinc-900">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M10 8 5 13l5 5" />
            <path d="M5 13h9a5 5 0 0 0 5-5V6" />
          </svg>
          Reply
        </button>
        {/* Only where a mouse or trackpad is present (not on phones or plain tablets): a mouse can't
            swipe, so Later and Done sit here with their keys. Touch swipes (D66). */}
        {inInbox && (
          <>
            <button onClick={onLater} title="Later (←)" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-[15px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900 [@media(any-pointer:fine)]:inline-flex">
              Later <span className="kbd">←</span>
            </button>
            <button onClick={onDone} title="Done (→)" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-[15px] font-semibold text-cherry hover:bg-cherry/10 [@media(any-pointer:fine)]:inline-flex">
              Done <span className="kbd">→</span>
            </button>
          </>
        )}
        </>
      }
    >
      {/* The exact email above, no summary (D61); only the priority fix stays, out of the way. */}
      <div className="mt-5 flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Correct priority">
        <span className="text-zinc-500">Wrong priority?</span>
        {PRIORITY_CHOICES.map((c) => {
          const active = item.rank?.corrected && priorityOf(item.rank.score).label === c.label;
          return (
            <button
              key={c.label}
              onClick={() => onRank(active ? null : c.score)}
              aria-pressed={Boolean(active)}
              className={`rounded-full border px-3 py-1 transition ${
                active ? "border-cherry bg-cherry text-white" : "border-zinc-300 text-zinc-600 hover:border-ink hover:text-ink dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-zinc-400"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    </FullEmail>
  );
}

const PRIORITY_CHOICES = [
  { label: "High", score: 85 },
  { label: "Normal", score: 50 },
  { label: "Low", score: 15 },
] as const;

// --- phone chrome -------------------------------------------------------------------


type Tab = "inbox" | "later" | "mail" | "search";

/** Native-style bottom tab bar on phones; desktop keeps the segmented tabs in the header. */
function TabBar({
  tab,
  onTab,
  onCompose,
  inboxCount,
  more,
  laterCount,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  onCompose: () => void;
  inboxCount: number | null;
  more: boolean;
  laterCount: number;
}) {
  const tabs: { id: Tab; label: string; badge?: string; icon: React.ReactNode }[] = [
    {
      id: "inbox",
      label: "Inbox",
      badge: inboxCount ? `${inboxCount > 99 ? "99" : inboxCount}${more || inboxCount > 99 ? "+" : ""}` : undefined,
      icon: <path d="M4 13.5V7.5a3.5 3.5 0 0 1 3.5-3.5h9A3.5 3.5 0 0 1 20 7.5v6M4 13.5v3a3.5 3.5 0 0 0 3.5 3.5h9a3.5 3.5 0 0 0 3.5-3.5v-3M4 13.5h3.6c.5 0 .9.3 1.1.7a3.6 3.6 0 0 0 6.6 0c.2-.4.6-.7 1.1-.7H20" />,
    },
    {
      id: "later",
      label: "Later",
      badge: laterCount ? String(laterCount > 99 ? "99+" : laterCount) : undefined,
      icon: (
        <>
          <circle cx="12" cy="13" r="7.5" />
          <path d="M12 9.5V13l2.4 1.6M4.5 5.5 7 3.5M19.5 5.5 17 3.5" />
        </>
      ),
    },
    {
      id: "mail",
      label: "Mail",
      icon: (
        <>
          <rect x="3.5" y="9" width="17" height="11" rx="3.2" />
          <path d="M6 5.8h12M8.5 2.8h7M9.5 13.5h5" />
        </>
      ),
    },
    {
      id: "search",
      label: "Search",
      icon: (
        <>
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path d="m16 16 4.2 4.2" />
        </>
      ),
    },
  ];
  const item = (key: string, label: string, icon: React.ReactNode, active: boolean, onClick: () => void, badge?: string) => (
    <button
      key={key}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={label === "New" ? "New email" : undefined}
      className={`relative flex flex-col items-center justify-center gap-1 rounded-[1.6rem] text-[11px] tracking-[0.01em] transition-all duration-200 active:scale-95 ${
        active
          ? "bg-zinc-900/[0.07] font-semibold text-ink dark:bg-white/[0.12] dark:text-white"
          : "font-medium text-zinc-500 dark:text-zinc-400"
      }`}
    >
      <span className="relative">
        <svg viewBox="0 0 24 24" className="h-[1.6rem] w-[1.6rem]" fill="none" stroke="currentColor" strokeWidth={active ? 2.1 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {icon}
        </svg>
        {badge && (
          <span className="absolute -right-3 -top-1.5 min-w-[1.15rem] rounded-full bg-cherry px-1 text-center text-[10px] font-bold leading-[1.15rem] text-white tabular-nums shadow-[0_2px_8px_rgb(210_4_45/0.45)] ring-2 ring-white dark:ring-zinc-900">
            {badge}
          </span>
        )}
      </span>
      {label}
    </button>
  );
  // A floating frosted-glass bar (D65): the current tab sits on a soft pill.
  return (
    <nav
      aria-label="Views"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.6rem)] z-20 mx-auto max-w-md rounded-[2.1rem] border border-white/70 bg-white/65 p-1.5 shadow-[0_18px_40px_-14px_rgb(10_10_11/0.35),inset_0_1px_0_rgb(255_255_255/0.6)] backdrop-blur-2xl backdrop-saturate-150 sm:hidden dark:border-white/10 dark:bg-zinc-900/60 dark:shadow-[0_18px_40px_-12px_rgb(0_0_0/0.8),inset_0_1px_0_rgb(255_255_255/0.08)]"
    >
      <div className="grid h-[3.9rem] grid-cols-5 gap-1">
        {tabs.map((t) => item(t.id, t.label, t.icon, tab === t.id, () => onTab(t.id), t.badge))}
        {item(
          "new",
          "New",
          <>
            <path d="M12 4H7.5A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5V12" />
            <path d="m17.2 3.8 3 3-7.4 7.4-3.6.6.6-3.6z" />
          </>,
          false,
          onCompose,
        )}
      </div>
    </nav>
  );
}

// --- low-priority batch (M9) -------------------------------------------------------------

type UnsubState = { kind: "checking" } | { kind: "none" } | { kind: "ready"; method: "one_click" | "mailto" | "link"; url?: string } | { kind: "working" } | { kind: "failed" };

/**
 * The end of the stack: everything left is low priority, shown as one list with one-tap
 * unsubscribe per sender and "Clear all". Which senders offer unsubscribe is checked lazily.
 */
function LowPriorityBatch({
  items,
  onClearAll,
  onUnsubscribed,
  onOpen,
  onReview,
  onError,
}: {
  items: FeedItem[];
  onClearAll: () => void;
  onUnsubscribed: (i: FeedItem) => void;
  onOpen: (i: FeedItem) => void;
  onReview: () => void;
  onError: (e: unknown) => void;
}) {
  const shown = items.slice(0, 30);
  const shownKey = shown.map((i) => i.id).join(",");
  const [state, setState] = useState<Record<string, UnsubState>>({});
  const asked = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const todo = (shownKey ? shownKey.split(",") : []).filter((id) => !asked.current.has(id));
    if (todo.length === 0) return;
    todo.forEach((id) => asked.current.add(id));
    const set = (id: string, v: UnsubState) => mounted.current && setState((s) => ({ ...s, [id]: v }));
    // Three at a time: each check reads one email's headers from Gmail.
    const queue = [...todo];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const r = await api<{ method: "one_click" | "mailto" | "link" | null; url?: string }>(`/api/threads/${id}/unsubscribe`);
          set(id, r.method ? { kind: "ready", method: r.method, url: r.url } : { kind: "none" });
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) return onError(err);
          set(id, { kind: "none" });
        }
      }
    };
    void Promise.all([worker(), worker(), worker()]);
  }, [shownKey, onError]);

  const run = async (item: FeedItem) => {
    setState((s) => ({ ...s, [item.id]: { kind: "working" } }));
    try {
      const r = await api<{ method: string; done: boolean; url?: string }>(`/api/threads/${item.id}/unsubscribe`, { method: "POST" });
      if (r.done) onUnsubscribed(item);
      else setState((s) => ({ ...s, [item.id]: r.url ? { kind: "ready", method: "link", url: r.url } : { kind: "failed" } }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onError(err);
      setState((s) => ({ ...s, [item.id]: { kind: "failed" } }));
    }
  };

  return (
    <div className="animate-rise">
      <div className="panel overflow-hidden">
        <div className="bg-ink px-6 pb-6 pt-7 text-white [background-image:radial-gradient(90%_80%_at_100%_0%,rgb(210_4_45/0.35),transparent_60%)] dark:bg-zinc-900">
          <p className="text-sm font-semibold text-zinc-400">The rest</p>
          <h2 className="mt-2 text-4xl font-semibold leading-none tracking-[-0.045em]">
            {items.length} low <span className="text-[#ff4d6d]">priority</span>
          </h2>
          <p className="mt-2 text-sm text-zinc-400">Newsletters and notifications. Unsubscribe in one tap, or clear them all.</p>
          <button onClick={onClearAll} className="btn-cherry mt-5 w-full py-3 text-base">
            Clear all {Math.min(items.length, 100)}
          </button>
        </div>
        <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
          {shown.map((item) => {
            const st = state[item.id] ?? { kind: "checking" };
            return (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                <button onClick={() => onOpen(item)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <Avatar name={senderName(item)} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{senderName(item)}</span>
                    <span className="block truncate text-xs text-zinc-500">{item.subject ?? "(no subject)"}</span>
                  </span>
                </button>
                {st.kind === "ready" && st.method === "link" && st.url ? (
                  <a
                    href={st.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    referrerPolicy="no-referrer"
                    onClick={() => onUnsubscribed(item)}
                    className="shrink-0 rounded-full border border-zinc-300 px-3 py-1.5 text-xs font-bold hover:border-cherry hover:text-cherry dark:border-zinc-700"
                    title="Opens the sender's unsubscribe page"
                  >
                    Unsubscribe ↗
                  </a>
                ) : st.kind === "ready" ? (
                  <button
                    onClick={() => void run(item)}
                    className="shrink-0 rounded-full bg-cherry px-3 py-1.5 text-xs font-bold text-white hover:brightness-95"
                  >
                    Unsubscribe
                  </button>
                ) : st.kind === "working" || st.kind === "checking" ? (
                  <span className="shrink-0 px-3 text-xs text-zinc-400">{st.kind === "working" ? "Unsubscribing…" : "…"}</span>
                ) : st.kind === "failed" ? (
                  <span className="shrink-0 px-3 text-xs text-cherry">Didn&apos;t work</span>
                ) : null}
              </li>
            );
          })}
        </ul>
        {items.length > shown.length && <p className="px-5 py-3 text-xs text-zinc-500">+ {items.length - shown.length} more, cleared with the rest</p>}
      </div>
      <button onClick={onReview} className="mx-auto mt-5 block text-sm font-medium text-zinc-500 hover:text-ink dark:hover:text-white">
        Review them one by one
      </button>
    </div>
  );
}
