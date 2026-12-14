"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { api, ApiError, limitMessage } from "@/lib/api";
import { DeleteAccountDialog } from "./account-dialog";
import { SearchView, type SearchSourceItem } from "./search-view";
import { SettingsDialog } from "./settings-dialog";
import { disablePush } from "@/lib/push";
import { Composer } from "./composer";

export type Me = {
  user: { email: string; name: string | null; tonePreference?: string | null; notifyThreshold?: number | null };
  account: { backfillCompletedAt: string | null };
  push?: { publicKey: string | null };
};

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

  const clearLowPriority = useCallback(() => {
    if (!queue || !items) return;
    const low = items.filter(isLow).slice(0, 100);
    if (low.length === 0) return;
    const batchId = newClientActionId();
    queue.enqueue({ clientActionId: batchId, threadId: `bulk:${batchId}`, type: "bulk_done", threadIds: low.map((i) => i.id) });
    const ids = new Set(low.map((i) => i.id));
    setItems((prev) => prev?.filter((i) => !ids.has(i.id)) ?? prev);
    showToast({ text: `Cleared ${low.length} low priority`, items: low, clientActionId: batchId });
  }, [queue, items, showToast]);

  const undo = useCallback(() => {
    if (!toast || !queue) return;
    // Not sent yet: just drop it. Already sent: send an undo for each thread.
    if (!queue.cancel(toast.clientActionId)) {
      for (const item of toast.items) queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "undo" }, 0);
    }
    const ids = new Set(toast.items.map((i) => i.id));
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

  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col">
      <header className="flex items-center justify-between px-5 pb-2 pt-4">
        <span className="text-xl font-semibold tracking-tight">Evok</span>
        <div className="flex items-center gap-3 text-sm text-zinc-500">
          {pendingCount > 0 && <span title="Actions waiting to reach Gmail">Syncing {pendingCount}…</span>}
          <span className="hidden sm:inline">{me.user.email}</span>
          <button onClick={signOut} className="rounded-md px-2 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800">
            Sign out
          </button>
          <button onClick={() => setSettingsOpen(true)} className="rounded-md px-2 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800">
            Settings
          </button>
        </div>
      </header>

      <nav className="mx-5 mb-4 flex gap-1 rounded-xl bg-zinc-200/70 p-1 text-sm dark:bg-zinc-800/70">
        {(["inbox", "later", "search"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-lg px-3 py-1.5 font-medium capitalize ${
              tab === t ? "bg-white shadow-sm dark:bg-zinc-900" : "text-zinc-600 dark:text-zinc-400"
            }`}
          >
            {t === "inbox" ? `Inbox${items ? ` · ${items.length}${cursor ? "+" : ""}` : ""}` : t === "later" ? "Later" : "Search"}
          </button>
        ))}
      </nav>

      {tab === "inbox" ? (
        items === null ? (
          <Centered>Loading inbox…</Centered>
        ) : items.length === 0 && !cursor ? (
          <Centered>
            <p className="text-3xl font-semibold">Inbox clear</p>
            <p className="text-zinc-500">Nothing left to triage from the last 30 days.</p>
          </Centered>
        ) : (
          <>
            {lowCount > 0 && (
              <div className="mx-5 -mt-1 mb-3 flex justify-end">
                <button
                  onClick={clearLowPriority}
                  className="rounded-lg px-2 py-1 text-sm text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                  title="Mark every low-priority thread as done (you can undo)"
                >
                  Clear {lowCount} low priority
                </button>
              </div>
            )}
            <CardStack items={items} onDone={markDone} onLater={setPicker} onOpen={setOpenThread} />
          </>
        )
      ) : tab === "later" ? (
        <LaterList items={later} onOpen={setOpenThread} onMoveToInbox={moveToInbox} />
      ) : (
        <SearchView onOpen={(src) => openById(src.threadId, src)} onAuthError={onError} />
      )}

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
        <div role="status" className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="rounded-xl bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">{toastMessage}</div>
        </div>
      )}
      {settingsOpen && (
        <SettingsDialog
          tone={tone}
          threshold={threshold}
          pushKey={me.push?.publicKey ?? null}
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
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="flex items-center gap-4 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
            <span className="max-w-[16rem] truncate">{toast.text}</span>
            <button onClick={undo} className="font-semibold text-amber-300 dark:text-amber-700">
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-24 text-center">{children}</div>;
}

// --- card stack -------------------------------------------------------------------

const SWIPE_THRESHOLD = 110;

function CardStack({
  items,
  onDone,
  onLater,
  onOpen,
}: {
  items: FeedItem[];
  onDone: (i: FeedItem) => void;
  onLater: (i: FeedItem) => void;
  onOpen: (i: FeedItem) => void;
}) {
  const visible = items.slice(0, 3);
  return (
    <div className="flex flex-1 flex-col items-center px-5">
      <div className="relative h-[22rem] w-full">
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
                className="absolute inset-0 rounded-3xl border border-zinc-200 bg-white shadow-sm transition-transform dark:border-zinc-800 dark:bg-zinc-900"
                style={{ transform: `translateY(${depth * 10}px) scale(${1 - depth * 0.04})`, opacity: 1 - depth * 0.25 }}
              />
            ),
          )}
      </div>
      <div className="mt-8 flex w-full gap-3">
        <button
          onClick={() => onLater(items[0])}
          className="flex-1 rounded-2xl border border-zinc-300 bg-white py-3 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
        >
          ← Later
        </button>
        <button
          onClick={() => onDone(items[0])}
          className="flex-1 rounded-2xl bg-zinc-900 py-3 font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Done →
        </button>
      </div>
      <p className="mt-4 hidden text-xs text-zinc-400 sm:block">
        Keys: → done · ← later · Enter open · R reply · Z undo
      </p>
    </div>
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
    if (dx > SWIPE_THRESHOLD) {
      setLeaving(true);
      setDx(window.innerWidth);
      setTimeout(() => onDone(item), 160);
      return;
    }
    if (dx < -SWIPE_THRESHOLD) onLater(item);
    else if (!moved.current) onOpen(item);
    setDx(0);
  };

  const progress = Math.min(Math.abs(dx) / SWIPE_THRESHOLD, 1);
  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`${senderName(item)}: ${item.subject ?? "no subject"}. Swipe right for done, left for later.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
        setDx(0);
      }}
      className="absolute inset-0 flex cursor-grab touch-pan-y select-none flex-col rounded-3xl border border-zinc-200 bg-white p-6 shadow-md active:cursor-grabbing dark:border-zinc-800 dark:bg-zinc-900"
      style={{
        transform: `translateX(${dx}px) rotate(${dx / 25}deg)`,
        transition: dragging && !leaving ? "none" : "transform 160ms ease-out",
      }}
    >
      <div
        className="pointer-events-none absolute left-6 top-6 rounded-lg border-2 border-emerald-500 px-2 py-0.5 text-sm font-bold uppercase text-emerald-500"
        style={{ opacity: dx > 0 ? progress : 0 }}
      >
        Done
      </div>
      <div
        className="pointer-events-none absolute right-6 top-6 rounded-lg border-2 border-amber-500 px-2 py-0.5 text-sm font-bold uppercase text-amber-500"
        style={{ opacity: dx < 0 ? progress : 0 }}
      >
        Later
      </div>
      <div className="mt-8 flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">
          {item.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-500" />}
          <span className="truncate font-semibold">{senderName(item)}</span>
        </span>
        <span className="shrink-0 text-sm text-zinc-500">{formatDate(item.lastMessageAt)}</span>
      </div>
      <h2 className="mt-3 line-clamp-2 text-xl font-semibold leading-snug tracking-tight">{item.subject ?? "(no subject)"}</h2>
      <RankBadges item={item} />
      <p className="mt-3 line-clamp-3 text-zinc-600 dark:text-zinc-400">
        {item.rank?.summary || item.preview || "No preview available."}
      </p>
      <div className="mt-auto flex items-center justify-between pt-4 text-sm text-zinc-500">
        <span>{item.messageCount > 1 ? `${item.messageCount} messages` : "1 message"}</span>
        <span>Tap to read</span>
      </div>
    </article>
  );
}

const CATEGORY_LABEL = { action: "Action", reply: "Reply", fyi: "FYI", promo: "Promo" } as const;

export function priorityOf(score: number): { label: string; className: string } {
  if (score >= 70) return { label: "High", className: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" };
  if (score >= LOW_PRIORITY_BELOW) return { label: "Normal", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" };
  return { label: "Low", className: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" };
}

function formatDue(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function RankBadges({ item }: { item: FeedItem }) {
  const r = item.rank;
  if (!r) return <p className="mt-2 text-xs text-zinc-400">Not ranked yet</p>;
  const p = priorityOf(r.score);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
      <span className={`rounded-md px-1.5 py-0.5 ${p.className}`}>
        {p.label}
        {r.corrected ? " · set by you" : ""}
      </span>
      {r.category !== "fyi" && <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{CATEGORY_LABEL[r.category]}</span>}
      {r.needsReply && <span className="rounded-md bg-blue-100 px-1.5 py-0.5 text-blue-700 dark:bg-blue-950 dark:text-blue-300">Needs reply</span>}
      {r.dueDate && <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950 dark:text-amber-300">Due {formatDue(r.dueDate)}</span>}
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
      <p className="mb-1 truncate text-sm text-zinc-500">{item.subject ?? "(no subject)"}</p>
      <h2 className="mb-4 text-lg font-semibold">Snooze until…</h2>
      <div className="grid gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            onClick={() => onPick(o.at)}
            className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-left hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
          >
            <span className="font-medium">{o.label}</span>
            <span className="text-sm text-zinc-500">{formatSnooze(o.at, now)}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <input
          type="datetime-local"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          aria-label="Custom snooze time"
          className="flex-1 rounded-xl border border-zinc-200 bg-transparent px-3 py-2 dark:border-zinc-800"
        />
        <button
          disabled={!customValid}
          onClick={() => customDate && onPick(customDate)}
          className="rounded-xl bg-zinc-900 px-4 py-2 font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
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
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-md rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-3xl dark:bg-zinc-900">{children}</div>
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
  if (items === null) return <Centered>Loading…</Centered>;
  if (items.length === 0)
    return (
      <Centered>
        <p className="text-xl font-semibold">Nothing snoozed</p>
        <p className="text-zinc-500">Swipe left on a card to bring it back later.</p>
      </Centered>
    );
  return (
    <ul className="mx-5 mb-8 divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
      {[...items]
        .sort((a, b) => (a.snoozeUntil ?? "").localeCompare(b.snoozeUntil ?? ""))
        .map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-4 py-3">
            <button onClick={() => onOpen(item)} className="min-w-0 flex-1 text-left">
              <span className="block truncate font-medium">{senderName(item)}</span>
              <span className="block truncate text-sm text-zinc-600 dark:text-zinc-400">{item.subject ?? "(no subject)"}</span>
              {item.snoozeUntil && (
                <span className="text-xs text-amber-600">Back {formatSnooze(new Date(item.snoozeUntil))}</span>
              )}
            </button>
            <button
              onClick={() => onMoveToInbox(item)}
              className="shrink-0 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Move to inbox
            </button>
          </li>
        ))}
    </ul>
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
    <div role="dialog" aria-modal aria-label="Thread" className="fixed inset-0 z-30 flex flex-col bg-zinc-50 dark:bg-black">
      <header className="flex items-center gap-3 border-b border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <button onClick={onClose} className="rounded-md px-2 py-1 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
          ← Back
        </button>
        <h1 className="min-w-0 flex-1 truncate font-semibold">{thread?.subject ?? item.subject ?? "(no subject)"}</h1>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-3 p-4">
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            {item.rank?.summary && <p className="text-sm">{item.rank.summary}</p>}
            <RankBadges item={item} />
            <div className="mt-3 flex items-center gap-2 text-sm" role="group" aria-label="Correct priority">
              <span className="text-zinc-500">Priority:</span>
              {PRIORITY_CHOICES.map((c) => {
                const active = item.rank?.corrected && priorityOf(item.rank.score).label === c.label;
                return (
                  <button
                    key={c.label}
                    onClick={() => onRank(active ? null : c.score)}
                    aria-pressed={Boolean(active)}
                    className={`rounded-lg border px-2.5 py-1 ${
                      active ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </section>
          {!thread && !failed && <p className="p-8 text-center text-zinc-500">Loading…</p>}
          {!thread && failed && <p className="p-8 text-center text-zinc-500">Could not load this conversation. Check your connection.</p>}
          {thread?.messages.map((m) => (
            <section key={m.id} className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate font-medium">
                  {m.isSentByUser ? "You" : m.from.name ?? m.from.email}
                  {m.from.name && !m.isSentByUser && <span className="ml-1 text-sm font-normal text-zinc-500">{m.from.email}</span>}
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
      <footer className="flex gap-3 border-t border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
        <button onClick={onReply} className="flex-1 rounded-xl border border-zinc-300 py-2.5 font-medium dark:border-zinc-700">
          Reply
        </button>
        {inInbox && (
          <>
          <button onClick={onLater} className="flex-1 rounded-xl border border-zinc-300 py-2.5 font-medium dark:border-zinc-700">
            Later
          </button>
          <button onClick={onDone} className="flex-1 rounded-xl bg-zinc-900 py-2.5 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
            Done
          </button>
          </>
        )}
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
<style>body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style>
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
        className="w-full rounded-lg bg-white"
        style={{ height }}
      />
    </div>
  );
}
