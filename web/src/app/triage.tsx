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
import { formatSnooze, snoozeOptions } from "@/lib/snooze";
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

export type Me = {
  user: { email: string; name: string | null; tonePreference?: string | null; notifyThreshold?: number | null };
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
  const [tab, setTab] = useState<"inbox" | "later" | "search">("inbox");
  /** M9: at the low-priority pile the stack becomes one list; this shows the cards instead. */
  const [reviewLow, setReviewLow] = useState(false);
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [later, setLater] = useState<FeedItem[] | null>(null);
  const [picker, setPicker] = useState<FeedItem | null>(null);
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
  const [toast, setToast] = useState<Toast | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [cleared, setCleared] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [threadCache] = useState(() => new Map<string, ThreadDetail>());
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

  const markDone = useCallback(
    (item: FeedItem, label = "Done") => {
      if (!queue) return;
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "done" });
      removeFromInbox(item.id);
      setCleared((c) => c + 1);
      setOpenThread(null);
      showToast({ text: `${label} · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId });
    },
    [queue, showToast],
  );

  const snooze = useCallback(
    (item: FeedItem, until: Date) => {
      if (!queue) return;
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "later", snoozeUntil: until.toISOString() });
      removeFromInbox(item.id);
      setCleared((c) => c + 1);
      const snoozed = { ...item, snoozeUntil: until.toISOString() };
      localLater.set(item.id, snoozed);
      setLater((prev) => (prev ? [...prev.filter((i) => i.id !== item.id), snoozed] : prev));
      setPicker(null);
      setOpenThread(null);
      showToast({ text: `Snoozed until ${formatSnooze(until)} · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId });
    },
    [queue, showToast, localLater],
  );

  const moveToInbox = useCallback(
    (item: FeedItem) => {
      if (!queue) return;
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
        setPicker(null);
        setOpenThread(null);
        return;
      }
      if (e.key === "z" || e.key === "u") return void undo();
      if (picker || replyTo || tab !== "inbox") return;
      const current = openThread ?? top;
      if (!current) return;
      if (e.key === "ArrowRight" || e.key === "e") markDone(current);
      else if (e.key === "ArrowLeft" || e.key === "l") setPicker(current);
      else if ((e.key === "Enter" || e.key === "o") && !openThread) setOpenThread(current);
      else if (e.key === "r") setReplyTo(current);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [top, openThread, picker, replyTo, tab, markDone, undo]);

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
      <header className="pt-safe sticky top-0 z-20 px-3 sm:px-6">
        <div className="mx-auto mt-3 flex w-full max-w-6xl items-center justify-between gap-4 rounded-full border border-zinc-200/80 bg-white/80 py-2 pl-5 pr-2 shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/75">
          <Wordmark className="text-[1.45rem]" />
          <nav className="mx-auto hidden rounded-full bg-zinc-100 p-1 text-sm sm:flex dark:bg-zinc-900" aria-label="Views">
            {(["inbox", "later", "search"] as const).map((t) => (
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
                ) : (
                  "Ask"
                )}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-2 text-sm text-zinc-500">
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
                className="grid h-10 w-10 place-items-center rounded-full bg-cherry font-bold text-white ring-offset-2 ring-offset-white hover:ring-2 hover:ring-cherry/50 dark:ring-offset-zinc-950"
              >
                {initials}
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

      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-6 sm:px-6 sm:pb-12 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)_minmax(0,1fr)]">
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
                <div className="mb-5 flex items-center justify-between">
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
                  <CardStack items={items} onDone={markDone} onLater={setPicker} onOpen={setOpenThread} onReply={setReplyTo} onUndo={toast ? undo : null} />
                )}
              </>
            )
          ) : tab === "later" ? (
            <LaterList items={later} onOpen={setOpenThread} onMoveToInbox={moveToInbox} />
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

      <TabBar tab={tab} onTab={setTab} inboxCount={items?.length ?? null} more={!!cursor} laterCount={later?.length ?? 0} />

      {openThread && (
        <ThreadView
          key={`${openThread.id}:${threadVersion}`}
          item={openThread}
          cache={threadCache}
          inInbox={tab === "inbox" && !!items?.some((i) => i.id === openThread.id)}
          onClose={() => setOpenThread(null)}
          onDone={() => markDone(openThread)}
          onLater={() => setPicker(openThread)}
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
        <div role="status" className={`fixed inset-x-0 z-50 flex justify-center px-4 ${openThread ? "bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:bottom-24" : "bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:bottom-6"}`}>
          <div className="animate-rise rounded-full bg-ink px-5 py-3 text-sm text-paper shadow-float dark:bg-zinc-100 dark:text-ink">{toastMessage}</div>
        </div>
      )}
      {settingsOpen && (
        <SettingsDialog
          tone={tone}
          threshold={threshold}
          pushKey={me.push?.publicKey ?? null}
          accounts={me.accounts ?? []}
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
      {picker && <LaterPicker item={picker} onPick={(d) => snooze(picker, d)} onClose={() => setPicker(null)} />}
      {toast && (
        <div role="status" className={`fixed inset-x-0 z-50 flex justify-center px-4 ${openThread ? "bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:bottom-24" : "bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:bottom-6"}`}>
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

const SWIPE_THRESHOLD = 110;
const CARD_HEIGHT = "h-[clamp(19rem,calc(100dvh-22rem),36rem)] sm:h-[30rem]";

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
  onDone,
  onLater,
  onOpen,
  onReply,
  onUndo,
}: {
  items: FeedItem[];
  onDone: (i: FeedItem) => void;
  onLater: (i: FeedItem) => void;
  onOpen: (i: FeedItem) => void;
  onReply: (i: FeedItem) => void;
  /** Null when there is nothing to undo. */
  onUndo: (() => void) | null;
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
              <SwipeCard key={item.id} item={item} onDone={onDone} onLater={onLater} onOpen={onOpen} />
            ) : (
              <div
                key={item.id}
                aria-hidden
                className="absolute inset-0 overflow-hidden rounded-[1.75rem] shadow-card transition-[transform,opacity] duration-300"
                style={{ backgroundImage: coverOf(item), transform: `translateY(${depth * 12}px) scale(${1 - depth * 0.045})`, opacity: 1 - depth * 0.3 }}
              >
                <div className="absolute inset-0 bg-black/25" />
              </div>
            ),
          )}
      </div>
      <div className="mt-7 flex w-full items-center justify-center gap-4 sm:mt-9 sm:gap-5">
        <RoundAction label="Undo" hint="Z" size="h-12 w-12" disabled={!onUndo} onClick={() => onUndo?.()} className="text-amber-500">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
        </RoundAction>
        <RoundAction label="Later" hint="←" size="h-[4.25rem] w-[4.25rem]" onClick={() => onLater(items[0])} className="text-ink dark:text-white">
          <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" />
          </svg>
        </RoundAction>
        <RoundAction label="Done" hint="→" size="h-[4.25rem] w-[4.25rem]" onClick={() => onDone(items[0])} className="text-cherry">
          <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        </RoundAction>
        <RoundAction label="Reply" hint="R" size="h-12 w-12" onClick={() => onReply(items[0])} className="text-sky-500">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M10 8 5 13l5 5" />
            <path d="M5 13h9a5 5 0 0 0 5-5V6" />
          </svg>
        </RoundAction>
      </div>
      <ShortcutLegend className="mt-6" />
    </div>
  );
}

function RoundAction({
  label,
  hint,
  size,
  className,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  hint: string;
  size: string;
  className: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={`${label} (${hint})`}
      className={`btn-round ring-1 ring-zinc-200/80 disabled:opacity-35 disabled:hover:scale-100 dark:ring-zinc-800 ${size} ${className}`}
    >
      {children}
    </button>
  );
}

function SwipeCard({
  item,
  onDone,
  onLater,
  onOpen,
}: {
  item: FeedItem;
  onDone: (i: FeedItem) => void;
  onLater: (i: FeedItem) => void;
  onOpen: (i: FeedItem) => void;
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);

  const onPointerDown = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY };
    moved.current = false;
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const d = e.clientX - start.current.x;
    if (Math.abs(d) > 6) moved.current = true;
    setDx(d);
  };
  const onPointerUp = () => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    if (Math.abs(dx) > SWIPE_THRESHOLD) haptic();
    if (dx > SWIPE_THRESHOLD) {
      setLeaving(true);
      setDx(window.innerWidth);
      setTimeout(() => onDone(item), 180);
      return;
    }
    if (dx < -SWIPE_THRESHOLD) onLater(item);
    else if (!moved.current) onOpen(item);
    setDx(0);
  };

  const progress = Math.min(Math.abs(dx) / SWIPE_THRESHOLD, 1);
  const name = senderName(item);
  const segments = Math.min(Math.max(item.messageCount, 1), 8);
  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`${name}: ${item.subject ?? "no subject"}. Swipe right for done, left for later.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
        setDx(0);
      }}
      className="absolute inset-0 flex animate-rise cursor-grab touch-pan-y select-none flex-col overflow-hidden rounded-[1.75rem] text-white shadow-[0_30px_60px_-24px_rgb(10_10_11/0.55)] outline-none ring-1 ring-black/5 focus-visible:ring-4 focus-visible:ring-cherry/50 active:cursor-grabbing dark:shadow-[0_30px_60px_-24px_rgb(0_0_0/0.9)] dark:ring-white/10"
      style={{
        backgroundImage: coverOf(item),
        transform: `translateX(${dx}px) rotate(${dx / 24}deg)`,
        transition: dragging && !leaving ? "none" : "transform 200ms cubic-bezier(0.2,0.8,0.2,1)",
      }}
    >
      {/* Soft light and texture, like a photo */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_55%_at_50%_28%,rgb(255_255_255/0.16),transparent_70%)]" />
      <div aria-hidden className="pointer-events-none absolute -right-6 -top-10 select-none text-[13rem] font-black leading-none tracking-[-0.08em] text-white/[0.06]">
        {initials(name)}
      </div>

      {/* Swipe tint and stamps */}
      <div aria-hidden className={`pointer-events-none absolute inset-0 ${dx >= 0 ? "bg-cherry" : "bg-white"}`} style={{ opacity: progress * (dx >= 0 ? 0.28 : 0.12) }} />
      <div
        aria-hidden
        className="pointer-events-none absolute left-6 top-24 z-10 rounded-xl border-[5px] border-white bg-cherry/20 px-3 py-0.5 text-4xl font-black uppercase tracking-[-0.03em] text-white"
        style={{ opacity: dx > 0 ? progress : 0, transform: `rotate(-16deg) scale(${0.85 + progress * 0.15})` }}
      >
        Done
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute right-6 top-24 z-10 rounded-xl border-[5px] border-white bg-black/20 px-3 py-0.5 text-4xl font-black uppercase tracking-[-0.03em] text-white"
        style={{ opacity: dx < 0 ? progress : 0, transform: `rotate(16deg) scale(${0.85 + progress * 0.15})` }}
      >
        Later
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

      {/* The sender, as the card's portrait */}
      <div className="relative flex flex-1 items-start justify-center pt-[8%]">
        <span
          aria-hidden
          className="grid h-28 w-28 place-items-center rounded-full bg-white/12 text-[2.6rem] font-black tracking-[-0.04em] shadow-[0_20px_50px_-15px_rgb(0_0_0/0.55)] ring-[6px] ring-white/20 backdrop-blur-sm sm:h-32 sm:w-32 sm:text-5xl"
        >
          {initials(name)}
        </span>
      </div>

      {/* Name, subject and summary on a dark fade, like a profile */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-5 pb-5 pt-24">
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
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        </div>
        <p className="mt-2 line-clamp-3 text-[15px] leading-snug text-white/75">{item.rank?.summary || item.preview || "No preview available."}</p>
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

// --- later picker -----------------------------------------------------------------

function LaterPicker({ item, onPick, onClose }: { item: FeedItem; onPick: (d: Date) => void; onClose: () => void }) {
  const [now] = useState(() => new Date());
  const options = useMemo(() => snoozeOptions(now), [now]);
  const [custom, setCustom] = useState("");
  const customDate = custom ? new Date(custom) : null;
  const customValid = customDate && !Number.isNaN(customDate.getTime()) && customDate.getTime() > now.getTime();

  return (
    <Sheet onClose={onClose} label="Snooze until">
      <p className="mb-3 truncate text-sm text-zinc-500">Later · {item.subject ?? "(no subject)"}</p>
      <h2 className="mb-6 text-4xl font-semibold leading-[1.05] tracking-[-0.045em]">
        Bring it back <Highlight>when</Highlight>?
      </h2>
      <div className="grid gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            onClick={() => onPick(o.at)}
            className="group flex items-center justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 text-left transition hover:border-ink dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-400"
          >
            <span className="font-medium">{o.label}</span>
            <span className="text-sm font-semibold text-zinc-500">{formatSnooze(o.at, now)}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <input
          type="datetime-local"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          aria-label="Custom snooze time"
          className="flex-1 rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm outline-none focus:border-ink dark:border-zinc-800 dark:bg-zinc-950"
        />
        <button
          disabled={!customValid}
          onClick={() => customDate && onPick(customDate)}
          className="btn-ink"
        >
          Snooze
        </button>
      </div>
    </Sheet>
  );
}

function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  return (
    <div role="dialog" aria-modal aria-label={label} className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" />
      <div className="pb-safe-6 relative w-full max-w-md animate-rise rounded-t-[2.25rem] border border-zinc-200/80 bg-zinc-50 p-6 shadow-float sm:rounded-[2.25rem] sm:pb-8 dark:border-zinc-800 dark:bg-zinc-900">
        <span aria-hidden className="mx-auto mb-5 block h-1 w-10 rounded-full bg-zinc-300 sm:hidden dark:bg-zinc-700" />
        {children}
      </div>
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
        <p className="mt-2 max-w-sm text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">Swipe left on a card and it comes back here, then to the top of your stack at the time you pick.</p>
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
  onDone: () => void;
  onLater: () => void;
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
    <div role="dialog" aria-modal aria-label="Thread" className="fixed inset-0 z-30 flex animate-rise flex-col bg-zinc-50 dark:bg-black">
      <header className="pt-safe px-3 sm:px-6">
        <div className="mx-auto mt-3 flex max-w-3xl items-center gap-3 rounded-full border border-zinc-200/80 bg-white/80 p-2 shadow-[0_8px_30px_-12px_rgb(10_10_11/0.18)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/75">
          <button onClick={onClose} className="btn-ghost border-transparent px-3.5 py-1.5 dark:border-transparent" aria-label="Back">
            ← <span className="hidden sm:inline">Back</span> <span className="kbd ml-1 hidden sm:inline-flex">Esc</span>
          </button>
        </div>
      </header>
      <div className="flex-1 overscroll-contain overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 px-4 pb-10 pt-6 sm:pt-8">
          <h1 className="text-[2rem] font-semibold leading-[1.06] tracking-[-0.045em] sm:text-[2.75rem]">{thread?.subject ?? item.subject ?? "(no subject)"}</h1>
          <section className="rounded-[2rem] bg-ink p-6 text-white [background-image:radial-gradient(90%_80%_at_100%_0%,rgb(210_4_45/0.35),transparent_60%)] dark:bg-zinc-900">
            <span className="eyebrow mb-2 flex items-center gap-1.5 text-zinc-400">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-cherry" />
              Evok summary
            </span>
            {item.rank?.summary ? <p className="text-[15px] leading-relaxed">{item.rank.summary}</p> : <p className="text-[15px] text-zinc-400">No summary yet.</p>}
            <RankBadges item={item} onDark />
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4 text-sm" role="group" aria-label="Correct priority">
              <span className="text-zinc-400">Wrong call? Set priority:</span>
              {PRIORITY_CHOICES.map((c) => {
                const active = item.rank?.corrected && priorityOf(item.rank.score).label === c.label;
                return (
                  <button
                    key={c.label}
                    onClick={() => onRank(active ? null : c.score)}
                    aria-pressed={Boolean(active)}
                    className={`rounded-full border px-3 py-1 transition ${
                      active ? "border-cherry bg-cherry text-white" : "border-white/20 text-paper hover:border-white/50"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </section>
          {!thread && !failed && <div className="panel h-48 animate-pulse" />}
          {!thread && failed && <p className="p-8 text-center text-zinc-500">Could not load this conversation. Check your connection.</p>}
          {thread?.messages.map((m) => (
            <section key={m.id} className="panel p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-3">
                <Avatar name={m.isSentByUser ? "You" : m.from.name ?? m.from.email ?? "?"} />
                <span className="truncate font-medium">
                  {m.isSentByUser ? "You" : m.from.name ?? m.from.email}
                  {m.from.name && !m.isSentByUser && <span className="ml-1.5 text-sm font-normal text-zinc-500">{m.from.email}</span>}
                </span>
                </span>
                <span className="shrink-0 text-xs text-zinc-500">{new Date(m.sentAt).toLocaleString()}</span>
              </div>
              {m.to && <p className="mt-0.5 truncate text-xs text-zinc-500">To: {m.to}</p>}
              <div className="mt-3">
                {m.html ? (
                  <EmailHtml html={m.html} />
                ) : (
                  <p className="whitespace-pre-wrap break-words text-sm">{m.text ?? "(empty message)"}</p>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>
      <footer className="pb-safe-3 px-3 sm:px-6 sm:pb-4">
        <div className="mx-auto mb-3 flex max-w-3xl gap-2 rounded-full border border-zinc-200/80 bg-white/85 p-2 shadow-[0_8px_30px_-12px_rgb(10_10_11/0.25)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/80">
          <button onClick={onReply} className="btn-ghost h-12 flex-1 border-transparent bg-zinc-100 dark:border-transparent dark:bg-zinc-900">
            Reply <span className="kbd hidden sm:inline-flex">R</span>
          </button>
          {inInbox && (
            <>
              <button onClick={onLater} className="btn-ghost h-12 flex-1 border-transparent bg-zinc-100 dark:border-transparent dark:bg-zinc-900">
                Later <span className="kbd hidden sm:inline-flex">←</span>
              </button>
              <button onClick={onDone} className="btn-cherry h-12 flex-1">
                Done <span className="opacity-70">→</span>
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

const PRIORITY_CHOICES = [
  { label: "High", score: 85 },
  { label: "Normal", score: 50 },
  { label: "Low", score: 15 },
] as const;

/**
 * Renders sanitised email HTML in a sandboxed frame: no scripts (no allow-scripts),
 * and a CSP that blocks remote images and fonts until the user asks for them.
 */
function EmailHtml({ html }: { html: string }) {
  const [showImages, setShowImages] = useState(false);
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const hasRemoteImages = /<img[^>]+src=["']?https?:/i.test(html) || /url\(\s*['"]?https?:/i.test(html);

  const imgSrc = showImages ? "data: cid: https: http:" : "data: cid:";
  const doc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:">
<base target="_blank">
<style>body{margin:0;padding:12px 14px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style>
</head><body>${html}</body></html>`;

  const measure = () => {
    const body = frame.current?.contentDocument?.body;
    if (body) setHeight(Math.min(Math.max(body.scrollHeight + 8, 60), 20000));
  };

  return (
    <div>
      {hasRemoteImages && !showImages && (
        <button onClick={() => setShowImages(true)} className="mb-2 rounded-lg bg-zinc-100 px-3 py-1 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          Remote images blocked · Show images
        </button>
      )}
      <iframe
        ref={frame}
        title="Email content"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={doc}
        onLoad={measure}
        className="w-full rounded-2xl bg-white"
        style={{ height }}
      />
    </div>
  );
}

// --- phone chrome -------------------------------------------------------------------

/** A short vibration when a swipe lands, where the phone supports it (Android Chrome). */
function haptic() {
  try {
    navigator.vibrate?.(12);
  } catch {
    // Not supported: ignore.
  }
}

type Tab = "inbox" | "later" | "search";

/** Native-style bottom tab bar on phones; desktop keeps the segmented tabs in the header. */
function TabBar({
  tab,
  onTab,
  inboxCount,
  more,
  laterCount,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  inboxCount: number | null;
  more: boolean;
  laterCount: number;
}) {
  const tabs: { id: Tab; label: string; badge?: string; icon: React.ReactNode }[] = [
    {
      id: "inbox",
      label: "Inbox",
      badge: inboxCount ? `${inboxCount > 99 ? "99" : inboxCount}${more || inboxCount > 99 ? "+" : ""}` : undefined,
      icon: <path d="M3.5 13.5 6 5.5h12l2.5 8M3.5 13.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5v-4.5M3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5" />,
    },
    {
      id: "later",
      label: "Later",
      badge: laterCount ? String(laterCount > 99 ? "99+" : laterCount) : undefined,
      icon: (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </>
      ),
    },
    {
      id: "search",
      label: "Ask",
      icon: (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m20 20-4.2-4.2" />
        </>
      ),
    },
  ];
  return (
    <nav
      aria-label="Views"
      className="pb-safe-3 fixed inset-x-0 bottom-0 z-20 px-4 sm:hidden"
    >
      <div className="mx-auto grid h-16 max-w-sm grid-cols-3 gap-1 rounded-full border border-zinc-200/80 bg-white/85 p-1.5 shadow-[0_12px_40px_-12px_rgb(10_10_11/0.3)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/85">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onTab(t.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-bold transition-colors ${
                active ? "bg-ink text-white dark:bg-white dark:text-ink" : "text-zinc-500 active:text-ink dark:active:text-white"
              }`}
            >
              <span className="relative">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={active ? 2.4 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {t.icon}
                </svg>
                {t.badge && (
                  <span className="absolute -right-3 -top-1.5 min-w-[1.15rem] rounded-full bg-cherry px-1 text-center font-mono text-[10px] leading-[1.15rem] text-white tabular-nums">
                    {t.badge}
                  </span>
                )}
              </span>
              {t.label}
            </button>
          );
        })}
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
