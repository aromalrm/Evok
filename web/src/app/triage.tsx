"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LOW_PRIORITY_BELOW, UNRANKED_SCORE, type FeedItem, type FeedPage, type TaskItem } from "@/lib/feed-types";
import type { ThreadDetail } from "@/server/threads";
import {
  ActionQueue,
  localStorageQueue,
  newClientActionId,
  sendResultFor,
  UNDO_WINDOW_MS,
  type QueuedAction,
} from "@/lib/action-queue";
import { mergeFeed } from "@/lib/merge-feed";
import { buildTimeline, firstWeekSection, summarize } from "@/lib/todo-timeline";
import { useBackStep } from "./use-back-step";
import { api, ApiError, limitMessage } from "@/lib/api";
import { DeleteAccountDialog } from "./account-dialog";
import { SearchView, type SearchSourceItem } from "./search-view";
import { SettingsDialog } from "./settings-dialog";
import { disablePush } from "@/lib/push";
import { Composer } from "./composer";
import { ReplySheet } from "./reply-sheet";
import { clearContacts } from "./recipients";
import { Alien, AlienButton } from "./alien";
import { ANSWER_LABEL, sendAnswer, takePendingAnswer } from "./invite-answer";
import { brandCover, type Brand } from "@/lib/brand-color";
import { initialsOf, prefetchSenders, SenderAvatar, useBrandColor } from "./sender-avatar";
import { ShortcutLegend, Wordmark } from "./onboarding";
import { Glow, Highlight } from "./landing";
import { Drawer, FIRST_FOLDERS, LABELS, type Category } from "./drawer";
import { TodoCalendar } from "./calendar";
import { TodoTimeline } from "./tasks";
import { FOLDERS, FolderMenu, FullEmail, MailView, NewEmail, type FolderId } from "./mail";
import { MessageList } from "./email-view";
import { cardTilt, flickTracker, haptic, stackStyle, swipeDirection, TURNED_AWAY_MS, zoomedIn } from "@/lib/swipe";
import { useOnce } from "@/lib/once";

export type Me = {
  user: { email: string; name: string | null; tonePreference?: string | null; notifyThreshold?: number | null; avatarUrl?: string | null };
  /** True when the server can store profile photos (D60). */
  photoUpload?: boolean;
  account: { backfillCompletedAt: string | null };
  /** Every connected Gmail account (M10). */
  accounts?: AccountInfo[];
  push?: { publicKey: string | null };
};

export type AccountInfo = { id: string; email: string; backfillCompletedAt: string | null; gmailLimited?: boolean };

/** True when more than one Gmail account is connected: cards then say which inbox they're from. */
const MultiAccount = createContext(false);

/** "work" from "work@company.com": short enough for a pill. */
function inboxLabel(email: string): string {
  const [local, domain] = email.split("@");
  return domain && !/^(gmail|googlemail)\.com$/i.test(domain) ? domain : local;
}

const FEED_CACHE = "evok:feed";
const LOCAL_KEYS = [FEED_CACHE, "evok:outbox", "evok:recent-questions"];

export { api, ApiError } from "@/lib/api";

export function clearLocalData() {
  for (const key of LOCAL_KEYS) localStorage.removeItem(key);
  clearContacts(); // D108: recipient suggestions live in memory only
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function senderName(item: Pick<FeedItem, "from">): string {
  return item.from.name ?? item.from.email ?? "Unknown sender";
}

type Toast = {
  id: string;
  text: string;
  items: FeedItem[];
  clientActionId: string;
  /** D127: Done on a To-do email: Undo puts it back in To-do, not the Inbox. */
  fromLater?: boolean;
};

const byRank = (a: FeedItem, b: FeedItem) =>
  (b.rank?.score ?? UNRANKED_SCORE) - (a.rank?.score ?? UNRANKED_SCORE) || b.lastMessageAt.localeCompare(a.lastMessageAt);

const isLow = (i: FeedItem) => i.rank !== null && i.rank.score < LOW_PRIORITY_BELOW;

/** Adding another Gmail account stopped: what the person sees in their inbox (M10). */
const ACCOUNT_ERRORS: Record<string, string> = {
  denied: "Adding the account was cancelled.",
  state_mismatch: "That took too long. Add the account again.",
  missing_scope: "Tick the Gmail box on Google's screen to add the account.",
  no_refresh_token: "Google didn't allow offline access. Add the account again.",
  account_in_use: "That Gmail account is already connected to another Evok account.",
  too_many_accounts: "You've connected the most Gmail accounts allowed during the beta.",
};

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
  /**
   * D126: an email opened from To-do shows as the Inbox card. The deck is To-do's emails in list
   * order, starting at the one tapped; `skipped` holds AI-picked ones swiped away this time.
   */
  const [todoDeck, setTodoDeck] = useState<string[] | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [tab, setTabState] = useState<Tab>("inbox");
  // Leaving To-do closes its card deck (D126).
  const setTab = useCallback((t: Tab) => {
    setTodoDeck(null);
    setTabState(t);
  }, []);
  const [folder, setFolder] = useState<FolderId>("all");
  const [folderMenu, setFolderMenu] = useState(false);
  // D85: the phone menu, the AI label filtering the cards, and the account a folder opens for.
  const [drawer, setDrawer] = useState(false);
  const [label, setLabel] = useState<Category | null>(null);
  // D126: a sidebar label shows every inbox email with it, loaded from the server page by page.
  const [labelFeed, setLabelFeed] = useState<{ label: Category; items: FeedItem[]; cursor: string | null } | null>(null);
  const [serverCounts, setServerCounts] = useState<Record<Category, number> | null>(null);
  /** Emails acted on here since they loaded (Done, To-do), so a label list drops them too. */
  const [gone, setGone] = useState<Map<string, { category: Category; at: number }>>(() => new Map());
  const [countsAt, setCountsAt] = useState(0);
  const [mailAccount, setMailAccount] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  /** M9: at the low-priority pile the stack becomes one list; this shows the cards instead. */
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [later, setLater] = useState<FeedItem[] | null>(null);
  const laterRef = useRef(later);
  useEffect(() => {
    laterRef.current = later;
  }, [later]);
  // D86: the AI's tasks, shown at the top of To-do.
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  /** D128: the tasks a Done ticked, per email, so its Undo unticks exactly those. */
  const tickedWith = useRef(new Map<string, string[]>());
  /** Done finishes an email's tasks with it (the server does the same when the Done lands). */
  const tickTasksOf = useCallback((threadIds: string[]) => {
    const at = new Date().toISOString();
    const ids = new Set(threadIds);
    setTasks((prev) => {
      const ticked = prev.filter((t) => ids.has(t.threadId) && !t.doneAt);
      // (An updater can run twice in development: a Set keeps each task once.)
      for (const t of ticked) tickedWith.current.set(t.threadId, [...new Set([...(tickedWith.current.get(t.threadId) ?? []), t.id])]);
      const tickedIds = new Set(ticked.map((t) => t.id));
      return ticked.length ? prev.map((t) => (tickedIds.has(t.id) ? { ...t, doneAt: at } : t)) : prev;
    });
  }, []);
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
  // D120: back from Google's calendar permission: send the answer that was tapped before leaving.
  // Also back from adding a Gmail account that didn't go through: the person stays in their inbox.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const accountError = params.get("account_error");
    const result = params.get("calendar");
    if (!result && !accountError) return;
    window.history.replaceState(null, "", "/");
    if (accountError) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the redirect URL
      return setToastMessage((Object.hasOwn(ACCOUNT_ERRORS, accountError) && ACCOUNT_ERRORS[accountError]) || "Couldn't add that account. Try again.");
    }
    const pending = takePendingAnswer();
    if (result === "wrong_account") return setToastMessage("Pick the Google account the invite came to, then try again.");
    if (result !== "connected") return setToastMessage(result === "denied" ? "Evok needs calendar access to answer invites." : "Couldn't connect the calendar. Try again.");
    if (!pending) return setToastMessage("Calendar connected. You can answer invites now.");
    sendAnswer(pending)
      .then((st) =>
        setToastMessage(st.state === "answered" ? `Said ${ANSWER_LABEL[pending.answer]} to "${pending.title}"` : "Couldn't answer that invite. Open it and try again."),
      )
      .catch(() => setToastMessage("Couldn't answer that invite. Open it and try again."));
  }, [setToastMessage]);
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

  /**
   * D128: what the person just did on each email, and when. A list asked of the server just
   * before an action reached it can still show the email in its old place; for a short while Evok
   * trusts the person's own action over such an answer (new mail in the thread still shows).
   */
  const recent = useRef(new Map<string, { to: "done" | "later" | "inbox"; at: number }>());
  const SETTLE_MS = 120_000;
  const settled = useCallback((id: string, to: "done" | "later" | "inbox") => recent.current.set(id, { to, at: Date.now() }), []);
  /** The emails a fresh answer for `view` must not bring back. */
  const stale = useCallback((i: FeedItem, view: "inbox" | "later"): boolean => {
    const r = recent.current.get(i.id);
    if (!r || Date.now() - r.at > SETTLE_MS || r.to === view) return false;
    return view === "later" || new Date(i.lastMessageAt).getTime() <= r.at;
  }, []);

  /** Threads with an unsent done/later action stay hidden even if the server still lists them. */
  const hiddenIds = useCallback(() => {
    const hidden = new Set<string>();
    for (const a of queue?.pending() ?? []) {
      if (a.type === "bulk_done") (a.threadIds ?? []).forEach((id) => hidden.add(id));
      else if (a.type === "undo") hidden.delete(a.threadId);
      else hidden.add(a.threadId);
    }
    return (i: FeedItem) => hidden.has(i.id) || stale(i, "inbox");
  }, [queue, stale]);

  // --- loading ----------------------------------------------------------------
  const prefetch = useCallback((list: FeedItem[]) => {
    for (const item of list.slice(0, 3)) {
      if (threadCache.has(item.id)) continue;
      loadThread(item.id)
        .then((t) => threadCache.set(item.id, t))
        .catch(() => {});
    }
  }, [threadCache]);

  const loadFeed = useCallback(
    async (after: string | null) => {
      try {
        const page = await api<FeedPage>(`/api/feed${after ? `?cursor=${encodeURIComponent(after)}` : ""}`);
        const hidden = hiddenIds();
        const fresh = page.items.filter((i) => !hidden(i));
        setItems((prev) => {
          const next = after && prev ? [...prev, ...fresh.filter((f) => !prev.some((p) => p.id === f.id))] : fresh;
          return next;
        });
        setCursor(page.nextCursor);
        if (page.counts) {
          setServerCounts(page.counts);
          setCountsAt(Date.now());
        }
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
      if (cached) setItems(cached.filter((i) => !hidden(i)));
    } catch {
      /* ignore a corrupt cache */
    }
    void loadFeed(null);
  }, [loadFeed, hiddenIds]);

  // D128: the saved copy follows every swipe, not only each load: saved at load time, a reload
  // showed a Done email again until the server answered.
  useEffect(() => {
    if (!items) return;
    try {
      localStorage.setItem(FEED_CACHE, JSON.stringify(items.slice(0, 50)));
    } catch {
      /* storage full or blocked: the cache is only a head start */
    }
  }, [items]);

  // Live updates: re-check the first page every 15 s and when the tab regains focus.
  useEffect(() => {
    const refresh = async () => {
      if (!navigator.onLine || document.visibilityState !== "visible") return;
      try {
        const page = await api<FeedPage>("/api/feed");
        const hidden = hiddenIds();
        const fresh = page.items.filter((i) => !hidden(i));
        setItems((prev) => (prev ? mergeFeed(prev, fresh, page.nextCursor === null) : fresh));
        if (page.counts) {
          setServerCounts(page.counts);
          setCountsAt(Date.now());
        }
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

  // D126: load the chosen label's emails from the server, and more as the list runs low.
  const labelLoading = useRef(false);
  const currentLabel = useRef<Category | null>(null);
  useEffect(() => {
    currentLabel.current = label;
  }, [label]);
  const loadLabel = useCallback(
    async (l: Category, after: string | null) => {
      labelLoading.current = true;
      try {
        const q = new URLSearchParams({ category: l, ...(after ? { cursor: after } : {}) });
        const page = await api<FeedPage>(`/api/feed?${q}`);
        // Another label was picked meanwhile: this answer is for a list no longer shown.
        if (currentLabel.current !== l) return;
        const hidden = hiddenIds();
        const fresh = page.items.filter((i) => !hidden(i));
        setLabelFeed((prev) =>
          prev && prev.label === l && after
            ? { label: l, items: [...prev.items, ...fresh.filter((f) => !prev.items.some((p) => p.id === f.id))], cursor: page.nextCursor }
            : { label: l, items: fresh, cursor: page.nextCursor },
        );
      } catch (err) {
        if (navigator.onLine) onError(err);
      } finally {
        labelLoading.current = false;
      }
    },
    [hiddenIds, onError],
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set once the request returns
    if (label) void loadLabel(label, null);
  }, [label, loadLabel]);
  const labelLeft = labelFeed ? labelFeed.items.filter((i) => !gone.has(i.id)).length : 0;
  useEffect(() => {
    if (!label || !labelFeed || labelFeed.label !== label || !labelFeed.cursor || labelLoading.current) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set once the request returns
    if (labelLeft < 5) void loadLabel(label, labelFeed.cursor);
  }, [label, labelFeed, labelLeft, loadLabel]);

  useEffect(() => {
    if (items) prefetch(items);
    if (items && cursor && items.length < 5 && !loadingMore.current) {
      loadingMore.current = true;
      void loadFeed(cursor).finally(() => (loadingMore.current = false));
    }
  }, [items, cursor, prefetch, loadFeed]);

  // D118: also loaded once at the start, so the To-do badge counts snoozed emails from the first
  // screen (it used to count only tasks until To-do was opened: 5, then 9).
  const laterLoaded = useRef(false);
  useEffect(() => {
    if (tab !== "later" && laterLoaded.current) return;
    laterLoaded.current = true;
    api<{ items: FeedItem[] }>("/api/later")
      .then((r) => {
        const pending = queue?.pending() ?? [];
        const fromServer = r.items.filter((i) => !pending.some((a) => a.threadId === i.id && a.type !== "later") && !stale(i, "later"));
        const local = [...localLater.values()].filter((i) => !fromServer.some((s) => s.id === i.id));
        setLater([...local, ...fromServer]);
      })
      // At startup the list only fills the To-do count; a failure there must not take over the
      // inbox. On the To-do tab itself the person is looking at it, so they hear about it.
      .catch((err) => (navigator.onLine && tab === "later" ? onError(err) : undefined));
  }, [tab, queue, onError, localLater, stale]);

  // D86: tasks load with the app (for the To-do count) and again each time To-do opens.
  useEffect(() => {
    api<{ items: TaskItem[] }>("/api/tasks")
      .then((r) => setTasks(r.items))
      .catch(() => undefined);
  }, [tab]);

  const toggleTask = useCallback(
    (t: TaskItem) => {
      const doneAt = t.doneAt ? null : new Date().toISOString();
      setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, doneAt } : x)));
      api(`/api/tasks/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: !!doneAt }) }).catch((err) => {
        setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, doneAt: t.doneAt } : x)));
        onError(err);
      });
    },
    [onError],
  );
  const openTasks = tasks.filter((t) => !t.doneAt).length;

  // --- actions ------------------------------------------------------------------
  const showToast = useCallback((t: Omit<Toast, "id">) => {
    const id = newClientActionId();
    setToast({ ...t, id });
    setTimeout(() => setToast((cur) => (cur?.id === id ? null : cur)), UNDO_WINDOW_MS);
  }, []);

  const removeFromInbox = (item: FeedItem) => {
    setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
    setGone((g) => new Map(g).set(item.id, { category: item.rank?.category ?? "fyi", at: Date.now() }));
  };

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
      const fromLater = !item.autoTodo && (localLater.has(item.id) || !!laterRef.current?.some((i) => i.id === item.id));
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "done" });
      settled(item.id, "done");
      tickTasksOf([item.id]);
      removeFromInbox(item);
      // Done leaves To-do too (an AI-picked Needs action email is in both, D126).
      localLater.delete(item.id);
      setLater((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
      setCleared((c) => c + 1);
      setOpenThread(null);
      showToast({ text: `${label} · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId, fromLater });
      return true;
    },
    [queue, showToast, localLater, settled, tickTasksOf],
  );

  /** Moves a thread to Later straight away, with no date: it stays there until moved back (D59). */
  const snooze = useCallback(
    (item: FeedItem): boolean => {
      if (!queue || !firstAction(item.id)) return false;
      const a = queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "later" });
      settled(item.id, "later");
      removeFromInbox(item);
      setCleared((c) => c + 1);
      const snoozed = { ...item, snoozeUntil: null, addedAt: new Date().toISOString() };
      localLater.set(item.id, snoozed);
      setLater((prev) => (prev ? [snoozed, ...prev.filter((i) => i.id !== item.id)] : prev));
      setOpenThread(null);
      showToast({ text: `Moved to To-do · ${senderName(item)}`, items: [item], clientActionId: a.clientActionId });
      return true;
    },
    [queue, showToast, localLater, settled],
  );

  const moveToInbox = useCallback(
    (item: FeedItem) => {
      if (!queue) return;
      acted.current.delete(item.id);
      queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: "undo" }, 0);
      settled(item.id, "inbox");
      localLater.delete(item.id);
      setLater((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
      setItems((prev) => (prev ? [{ ...item, snoozeUntil: null }, ...prev] : prev));
      setGone((g) => {
        const n = new Map(g);
        n.delete(item.id);
        return n;
      });
    },
    [queue, localLater, settled],
  );

  const unsubscribed = useCallback((item: FeedItem) => markDone(item, "Unsubscribed"), [markDone]);

  const clearLowPriority = useCallback(() => {
    if (!queue || !items) return;
    const low = items.filter(isLow).slice(0, 100);
    if (low.length === 0) return;
    const batchId = newClientActionId();
    queue.enqueue({ clientActionId: batchId, threadId: `bulk:${batchId}`, type: "bulk_done", threadIds: low.map((i) => i.id) });
    const ids = new Set(low.map((i) => i.id));
    for (const id of ids) settled(id, "done");
    tickTasksOf([...ids]);
    setItems((prev) => prev?.filter((i) => !ids.has(i.id)) ?? prev);
    setGone((g) => {
      const n = new Map(g);
      for (const i of low) n.set(i.id, { category: i.rank?.category ?? "fyi", at: Date.now() });
      return n;
    });
    setCleared((c) => c + low.length);
    showToast({ text: `Cleared ${low.length} low priority`, items: low, clientActionId: batchId });
  }, [queue, items, showToast, settled, tickTasksOf]);

  const undo = useCallback(() => {
    if (!toast || !queue) return;
    for (const item of toast.items) acted.current.delete(item.id);
    // Not sent yet: just drop it. Already sent: send an undo for each thread.
    // A To-do email marked Done goes back to To-do: "later" again, as the server's undo means Inbox.
    const back = toast.fromLater ? "later" : "undo";
    if (!queue.cancel(toast.clientActionId)) {
      for (const item of toast.items) queue.enqueue({ clientActionId: newClientActionId(), threadId: item.id, type: back }, 0);
    }
    const ids = new Set(toast.items.map((i) => i.id));
    for (const id of ids) settled(id, toast.fromLater ? "later" : "inbox");
    const unticked = new Set([...ids].flatMap((id) => tickedWith.current.get(id) ?? []));
    for (const id of ids) tickedWith.current.delete(id);
    if (unticked.size) setTasks((prev) => prev.map((t) => (unticked.has(t.id) ? { ...t, doneAt: null } : t)));
    if (toast.fromLater) {
      for (const item of toast.items) localLater.set(item.id, item);
      setGone((g) => new Map([...g].filter(([id]) => !ids.has(id))));
      setLater((prev) => (prev ? [...toast.items, ...prev.filter((i) => !ids.has(i.id))] : prev));
      setCleared((c) => Math.max(0, c - ids.size));
      setToast(null);
      return;
    }
    setCleared((c) => Math.max(0, c - ids.size));
    for (const id of ids) localLater.delete(id);
    setLater((prev) => prev?.filter((i) => !ids.has(i.id)) ?? prev);
    setGone((g) => new Map([...g].filter(([id]) => !ids.has(id))));
    setItems((prev) => {
      if (!prev) return prev;
      const rest = prev.filter((i) => !ids.has(i.id));
      // One card goes back on top; a bulk clear goes back to its ranked places.
      return toast.items.length === 1 ? [...toast.items, ...rest] : [...rest, ...toast.items].sort(byRank);
    });
    setToast(null);
  }, [toast, queue, localLater, settled]);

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

  const [aiReply, setAiReply] = useState<{ points: string; files: File[] } | null>(null);
  const replySent = (item: FeedItem, done: boolean) => {
    setReplyTo(null);
    setAiReply(null);
    threadCache.delete(item.id);
    if (done) markDone(item, "Sent and done");
    else {
      setThreadVersion((v) => v + 1);
      setToastMessage(`Reply sent to ${senderName(item)}`);
    }
  };

  const signOut = async () => {
    await disablePush().catch(() => {});
    await queue?.flush();
    clearLocalData();
    onSignOut();
  };

  const remaining = items?.length ?? 0;
  const initials = (me.user.name ?? me.user.email ?? "?").trim().charAt(0).toUpperCase() || "?";

  /** The avatar and its menu: in the phone header (opens down) and the PC sidebar (opens up). */
  const accountMenu = (placement: "up" | "down") => (
            <div className={`relative ${placement === "up" ? "w-full" : ""}`}>
              <button
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Account menu"
                aria-expanded={menuOpen}
                className={placement === "up" ? "group flex w-full items-center gap-3 rounded-2xl p-1.5 text-left hover:bg-zinc-100 lg:p-2 dark:hover:bg-zinc-900" : undefined}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-cherry font-bold text-white ring-offset-2 ring-offset-white group-hover:ring-2 group-hover:ring-cherry/50 dark:ring-offset-zinc-950">
                  {avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a private, per-user image behind the session
                    <img src={avatar} alt="" className="h-full w-full object-cover" onError={() => setAvatar(null)} />
                  ) : (
                    initials
                  )}
                </span>
                {placement === "up" && (
                  <span className="hidden min-w-0 lg:block">
                    <span className="block truncate text-sm font-semibold text-ink dark:text-white">{me.user.name ?? "Account"}</span>
                    <span className="block truncate text-xs text-zinc-500">{me.user.email}</span>
                  </span>
                )}
              </button>
              {menuOpen && (
                <>
                  <button aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div role="menu" className={`surface absolute z-20 w-60 animate-rise overflow-hidden p-1.5 text-sm ${placement === "up" ? "bottom-14 left-0" : "right-0 top-12"}`}>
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
  );


  const categoryOf = (i: FeedItem): Category => i.rank?.category ?? "fyi";
  const fromServer = label && labelFeed?.label === label ? labelFeed.items.filter((i) => !gone.has(i.id)) : null;
  // Until the label's list arrives, the cards already loaded stand in.
  const shown = items && label ? (fromServer ?? items.filter((i) => categoryOf(i) === label)) : items;
  const localCounts = { action: 0, reply: 0, fyi: 0, promo: 0 } as Record<Category, number>;
  for (const i of items ?? []) localCounts[categoryOf(i)]++;
  // The server's counts, less what was swiped away since they came (shown at once, D126).
  let labelCounts = localCounts;
  if (serverCounts) {
    labelCounts = { ...serverCounts };
    for (const g of gone.values()) if (g.at >= countsAt) labelCounts[g.category] = Math.max(0, labelCounts[g.category] - 1);
  }

  // D126: the To-do card deck, in the order the To-do list shows its emails.
  const byId = new Map((later ?? []).map((i) => [i.id, i]));
  const deckItems =
    tab === "later" && todoDeck
      ? todoDeck.flatMap((id) => {
          const i = byId.get(id);
          // Done or sent back to the Inbox from the deck: it has left `later` (skipped: AI-picked).
          return i && !skipped.has(id) ? [i] : [];
        })
      : [];
  const openFromTodo = (item: FeedItem) => {
    const order = buildTimeline([], later ?? [], new Date()).flatMap((sec) => sec.rows.flatMap((r) => (r.kind === "email" ? [r.item.id] : [])));
    const at = order.indexOf(item.id);
    // An Inbox email shown in the To-do calendar is not in the deck: open it on its own.
    if (at < 0) return setOpenThread(item);
    setSkipped(new Set());
    setTodoDeck([...order.slice(at), ...order.slice(0, at)]);
  };
  const closeDeck = () => setTodoDeck(null);
  const deckOpen = deckItems.length > 0;
  useBackStep(deckOpen, "#todo", closeDeck);
  useEffect(() => {
    if (!deckOpen || openThread) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setTodoDeck(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deckOpen, openThread]);


  /** Left on a To-do card: back to the Inbox. An AI-picked one is in the Inbox already: skip it. */
  const deckLeft = useCallback(
    (item: FeedItem): boolean => {
      if (!firstAction(item.id)) return false;
      setOpenThread((cur) => (cur?.id === item.id ? null : cur));
      if (item.autoTodo) setSkipped((k) => new Set(k).add(item.id));
      else {
        moveToInbox(item);
        setToastMessage(`Back in Inbox · ${senderName(item)}`);
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- firstAction reads a ref
    [moveToInbox],
  );

  // --- keyboard -----------------------------------------------------------------
  // The card on screen: the To-do deck's, a label's, or the Inbox's (D127: a label view used to
  // act on the Inbox's first card, not the one shown).
  const inDeck = deckItems.length > 0;
  const top = inDeck ? deckItems[0] : (shown?.[0] ?? null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Escape on an open email is handled by the email itself (D116), so it plays the close animation.
      if (e.key === "Escape") return;
      if (e.key === "z" || e.key === "u") return void undo();
      if (replyTo || composing || (tab !== "inbox" && !inDeck)) return;
      const current = openThread ?? top;
      if (!current) return;
      if (e.key === "ArrowRight" || e.key === "e") markDone(current);
      else if (e.key === "ArrowLeft" || e.key === "l") (inDeck ? deckLeft : snooze)(current);
      else if ((e.key === "Enter" || e.key === "o") && !openThread) setOpenThread(current);
      else if (e.key === "r") setReplyTo(current);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [top, inDeck, deckLeft, openThread, replyTo, composing, tab, markDone, snooze, undo]);

  // D79: phones show the top card edge to edge, under the floating bar and the tab bar.
  const fullCard = (tab === "inbox" && !!shown && shown.length > 0) || deckItems.length > 0;
  // D99: on phones the floating bar turns solid once the email is scrolled up under it.
  const [cardScrolled, setCardScrolled] = useState(false);
  const overCard = fullCard && !cardScrolled;

  return (
    <MultiAccount.Provider value={(me.accounts?.length ?? 1) > 1}>
    <div className="landing relative isolate flex w-full flex-1 flex-col overflow-x-clip bg-zinc-50 sm:flex-row sm:overflow-y-clip dark:bg-black">
      <Glow />
      <GmailLimitNotice accounts={me.accounts ?? []} />
      {/* PC (D67): a sidebar for getting around, and the big card in the middle */}
      <Sidebar
        tab={tab}
        onTab={setTab}
        onCompose={() => setComposing(true)}
        inboxCount={items?.length ?? null}
        more={!!cursor}
        laterCount={(later?.length ?? 0) + openTasks}
        pendingCount={pendingCount}
        account={accountMenu("up")}
        where={{ folder, accountId: mailAccount, label }}
        labelCounts={labelCounts}
        onFolder={(f) => {
          setFolder(f);
          setTab("mail");
        }}
        onLabel={(l) => {
          setLabel(l);
          setTab("inbox");
        }}
        onInbox={() => {
          setLabel(null);
          setTab("inbox");
        }}
        onSettings={() => setSettingsOpen(true)}
      />
      <div className="relative flex min-w-0 flex-1 flex-col">
      {/* D79: on phones the card fills the screen, so the bar floats over its top with no background. */}
      <header
        className={
          fullCard && !overCard
            ? "pt-safe absolute inset-x-0 top-0 z-30 border-b border-zinc-200/70 bg-zinc-50/90 px-4 backdrop-blur-xl sm:hidden dark:border-zinc-800/70 dark:bg-black/85"
            : fullCard
            ? "pt-safe pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/35 to-transparent px-4 sm:hidden [&_a]:pointer-events-auto [&_button]:pointer-events-auto"
            : "pt-safe sticky top-0 z-20 bg-zinc-50/90 px-4 backdrop-blur-xl sm:hidden dark:bg-black/90"
        }
      >
        <div className="mx-auto flex h-14 w-full items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={() => setDrawer(true)}
              aria-label="Open menu"
              aria-expanded={drawer}
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${overCard ? "bg-black/25 text-white backdrop-blur-md" : "border border-zinc-200/80 bg-white text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-white"}`}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <Wordmark className={`text-[1.45rem] ${overCard ? "!text-white drop-shadow-[0_1px_6px_rgb(0_0_0/0.35)]" : ""}`} />
            {deckOpen && (
              <button
                onClick={closeDeck}
                aria-label="Back to the To-do list"
                className={`flex min-w-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${overCard ? "bg-black/25 text-white backdrop-blur-md" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"}`}
              >
                <span className="truncate">To-do</span>
                <span aria-hidden>✕</span>
              </button>
            )}
            {tab === "inbox" && label && (
              <button
                onClick={() => setLabel(null)}
                aria-label={`Show all mail, not only ${LABELS.find((l) => l.id === label)?.label}`}
                className={`flex min-w-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${overCard ? "bg-black/25 text-white backdrop-blur-md" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"}`}
              >
                <span className="truncate">{LABELS.find((l) => l.id === label)?.label}</span>
                <span aria-hidden>×</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            {/* D119: reading the email under the card, Reply is up here (the card's row has scrolled away). */}
            {fullCard && !overCard && (deckItems[0] ?? shown?.[0]) && (
              <button
                onClick={() => setReplyTo(deckItems[0] ?? shown![0])}
                className="flex items-center gap-1 whitespace-nowrap rounded-full bg-cherry py-1 pl-1.5 pr-3.5 text-xs font-bold text-white shadow-[0_8px_20px_-10px_rgb(210_4_45/0.8)] active:scale-[0.97]"
              >
                <Alien mood="idle" className="alien-solo h-6 w-6 text-white" />
                Reply
              </button>
            )}
            {tab === "inbox" && lowCount > 0 && !label && !(fullCard && !overCard) && (
              <button
                onClick={clearLowPriority}
                title="Mark every low-priority thread as done (you can undo)"
                className="whitespace-nowrap rounded-full border border-zinc-200/80 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-600 active:text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                Clear {lowCount} low
              </button>
            )}
            {accountMenu("down")}
          </div>
        </div>
      </header>

      <div className={`mx-auto flex w-full max-w-3xl flex-1 flex-col sm:px-8 ${tab === "later" ? "lg:max-w-5xl" : ""} sm:pb-10 sm:pt-8 lg:px-10 ${fullCard ? "" : "px-3 pb-[calc(env(safe-area-inset-bottom)+5.75rem)] pt-1"}`}>
        <main className="flex min-w-0 flex-1 flex-col">
          {tab === "inbox" ? (
            items === null ? (
              <CardSkeleton />
            ) : items.length === 0 && !cursor ? (
              <InboxClear cleared={cleared} />
            ) : label && shown && shown.length === 0 ? (
              <Centered>
                <p className="text-[1.4rem] font-semibold tracking-[-0.02em]">Nothing in {LABELS.find((l) => l.id === label)?.label}</p>
                <button onClick={() => setLabel(null)} className="btn-ghost mt-4 px-4 py-2 text-sm">
                  Show all mail
                </button>
              </Centered>
            ) : (
              <>
                <div className="mx-auto mb-14 hidden w-full max-w-[34rem] items-center gap-4 sm:flex">
                    <p className="shrink-0 text-sm text-zinc-500">
                      <span className="text-base font-bold text-ink dark:text-zinc-100">{label ? labelCounts[label] : `${remaining}${cursor ? "+" : ""}`}</span> to go
                    </p>
                    <div
                      role="progressbar"
                      aria-label="Cleared today"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round((100 * cleared) / Math.max(cleared + remaining, 1))}
                      className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
                    >
                      <div className="h-full rounded-full bg-cherry transition-[width] duration-500" style={{ width: `${Math.max(3, (100 * cleared) / Math.max(cleared + remaining, 1))}%` }} />
                    </div>
                    {lowCount > 0 && (
                      <button
                        onClick={clearLowPriority}
                        className="shrink-0 rounded-full border border-zinc-200/80 bg-white px-3.5 py-1.5 text-sm font-semibold text-zinc-600 hover:border-ink hover:text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-400 dark:hover:text-zinc-100"
                        title="Mark every low-priority thread as done (you can undo)"
                      >
                        Clear {lowCount} low
                      </button>
                    )}
                  </div>
                <CardStack items={shown ?? items} cache={threadCache} epoch={cacheEpoch} onDone={markDone} onLater={snooze} onOpen={setOpenThread} onUnsubscribed={unsubscribed} onError={onError} onScrolled={setCardScrolled} onReply={setReplyTo} />
              </>
            )
          ) : tab === "later" && deckItems.length > 0 ? (
            <>
            {/* PC: the way back to the list, where the Inbox shows its progress (phones: the chip). */}
            <div className="mx-auto mb-14 hidden w-full max-w-[34rem] items-center justify-between gap-4 sm:flex">
              <button onClick={closeDeck} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800">
                <span aria-hidden>←</span> To-do list
              </button>
              <p className="text-sm text-zinc-500">
                <span className="text-base font-bold text-ink dark:text-zinc-100">{deckItems.length}</span> to go
              </p>
            </div>
            <CardStack
              key={todoDeck?.[0]}
              items={deckItems}
              cache={threadCache}
              epoch={cacheEpoch}
              onDone={markDone}
              onLater={deckLeft}
              leftLabel="Inbox"
              onOpen={setOpenThread}
              onUnsubscribed={unsubscribed}
              onError={onError}
              onScrolled={setCardScrolled}
              onReply={setReplyTo}
            />
            </>
          ) : tab === "later" ? (
            <LaterList
              items={later}
              tasks={tasks}
              inbox={items ?? []}
              onToggleTask={toggleTask}
              onOpenTask={(t) => openById(t.threadId, { subject: t.subject, from: t.from, sentAt: t.sentAt })}
              onOpen={openFromTodo}
              onMoveToInbox={moveToInbox}
            />
          ) : tab === "mail" ? (
            <MailView
              key={mailAccount ?? "first"}
              folder={folder}
              accounts={me.accounts ?? []}
              initialAccountId={mailAccount}
              onPickFolder={() => setFolderMenu(true)}
              onAuthError={onError}
            />
          ) : (
            <SearchView onOpen={(src) => openById(src.threadId, src)} onAuthError={onError} />
          )}
        </main>
      </div>
      </div>

      {/* D118: no mascot floating over lists any more: on the inbox it is the card's Reply button,
          in an open email the Reply button in its bar; Compose (tab bar) has the voice alien. */}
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
        laterCount={(later?.length ?? 0) + openTasks}
      />
      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        where={{ tab, folder, accountId: mailAccount, label }}
        accounts={me.accounts ?? []}
        inboxCount={items?.length ?? null}
        laterCount={(later?.length ?? 0) + openTasks}
        labelCounts={labelCounts}
        onInbox={() => {
          setLabel(null);
          setTab("inbox");
        }}
        onTodo={() => setTab("later")}
        onFolder={(f, accountId) => {
          setFolder(f);
          if (accountId) setMailAccount(accountId);
          setTab("mail");
        }}
        onLabel={(l) => {
          setLabel(l);
          setTab("inbox");
        }}
        onSettings={() => setSettingsOpen(true)}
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
          onClose={() => {
            setComposing(false);
          }}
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
          onUnsubscribed={unsubscribed}
          onError={onError}
        />
      )}
      {replyTo && !aiReply && (
        <ReplySheet
          threadId={replyTo.id}
          to={senderName(replyTo)}
          subject={replyTo.subject}
          canMarkDone={!!items?.some((i) => i.id === replyTo.id) || !!later?.some((i) => i.id === replyTo.id)}
          onClose={() => setReplyTo(null)}
          onAuthError={onError}
          onDraftWithAi={(points, files) => setAiReply({ points, files })}
          onSent={(done) => replySent(replyTo, done)}
        />
      )}
      {replyTo && aiReply && (
        <Composer
          threadId={replyTo.id}
          subject={replyTo.subject}
          initialTone={tone}
          initialPoints={aiReply.points}
          initialFiles={aiReply.files}
          onToneSaved={setTone}
          onClose={() => {
            setAiReply(null);
            setReplyTo(null);
          }}
          onAuthError={onError}
          onSent={(done) => replySent(replyTo, done)}
        />
      )}
      {toastMessage && !toast && (
        <div role="status" className={openThread ? TOAST_OVER_EMAIL : TOAST_SPOT}>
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
          onSignOut={() => {
            setSettingsOpen(false);
            void signOut();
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
        <div role="status" className={openThread ? TOAST_OVER_EMAIL : TOAST_SPOT}>
          <div key={toast.id} className="flex animate-rise items-center gap-3 rounded-full bg-ink py-2 pl-5 pr-2 text-sm text-paper shadow-float dark:bg-zinc-100 dark:text-ink">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cherry" />
            <span className="max-w-[16rem] truncate">{toast.text}</span>
            <button onClick={undo} className="rounded-full bg-cherry px-3.5 py-1.5 font-medium text-white hover:brightness-95">
              Undo <span className="ml-1 hidden font-mono text-[0.6875rem] opacity-60 sm:inline">Z</span>
            </button>
          </div>
        </div>
      )}
    </div>
    </MultiAccount.Provider>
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
          className={`skeleton mb-4 rounded-full ${i === 1 ? "h-7" : "h-3"}`}
          style={{ width: `${w}%`, marginTop: i === 1 ? 28 : undefined }}
        />
      ))}
    </div>
  );
}

function InboxClear({ cleared }: { cleared: number }) {
  return (
    <div className="flex flex-1 animate-rise flex-col items-center justify-center py-20 text-center">
      {/* D114: the alien dances when you've just cleared the stack, and sleeps when there was nothing to do. */}
      <Alien pose="full" mood={cleared > 0 ? "dancing" : "sleeping"} className="mb-6 h-40 w-40 text-cherry" />
      <p className="text-5xl font-semibold leading-[1.04] tracking-[-0.045em] sm:text-6xl">
        Inbox <Highlight>zero</Highlight>
      </p>
      <p className="mt-5 max-w-sm text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">
        {cleared > 0 ? `${cleared} cleared this session. ` : ""}Nothing left to triage from the last 30 days. New mail lands here as it arrives.
      </p>
    </div>
  );
}

// --- card stack -------------------------------------------------------------------

/**
 * Where the Undo and limit messages appear. On phones the card fills the space down to the tab
 * bar, so a message at the bottom covered the card's last line; it shows over the header instead,
 * like a phone notification. On PC it stays at the bottom.
 */
/** D116: on phones, just under the top bar (menu, logo, avatar stay visible); on PC, at the bottom. */
const TOAST_SPOT = "fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4rem)] z-50 flex justify-center px-4 sm:top-auto sm:bottom-6 sm:pl-[5.5rem] lg:pl-64";
/** An open email has no tab bar and its Back button sits at the top, so there it stays at the bottom. */
const TOAST_OVER_EMAIL = "fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] z-50 flex justify-center px-4 sm:bottom-24";

/** The fan's lean goes in a CSS variable that only PC uses (D79): phones stack the cards flat. */
function fanVars({ transform, ...rest }: React.CSSProperties): React.CSSProperties {
  return transform ? ({ ...rest, "--fan": transform } as React.CSSProperties) : rest;
}

/** Phones (D79): the whole screen; the bar and the tab bar float over the card. PC: as before. */
const DECK_HEIGHT = "h-[100dvh] min-h-[26rem] sm:h-[min(48rem,calc(100dvh-11rem))] sm:min-h-[34rem]";

/** Phones: the whole screen between the Evok bar and the tab bar (D62). */
const CARD_HEIGHT = "h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-9.5rem)] min-h-[26rem] sm:h-[min(48rem,calc(100dvh-11rem))] sm:min-h-[34rem]";

const initials = (name: string) => initialsOf(name);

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

/**
 * D70: the brand colour over the card's own cover. Known at once for most senders (kept on the
 * device, loaded ahead); when it arrives late it fades in instead of snapping.
 */
function BrandLayer({ brand }: { brand: Brand | null }) {
  const [last, setLast] = useState(brand);
  if (brand && brand !== last) setLast(brand);
  const shown = brand ?? last;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 transition-opacity duration-300"
      style={{ backgroundImage: shown ? brandCover(shown) : undefined, opacity: brand ? 1 : 0 }}
    />
  );
}

/**
 * D71: one load per email at a time. The stack loads the next cards' emails ahead, and the card
 * waiting underneath asks for its own as it appears; each load reads Gmail (D70), so they share.
 */
const loading = new Map<string, Promise<ThreadDetail>>();
/** D117: when to ask Gmail again for an email that came back as Evok's saved copy. */
const RETRY_SAVED_MS = [5_000, 30_000, 120_000];

/** Asks again on that schedule until Gmail sends the whole email; returns a stop function. */
function retrySaved(id: string, onFresh: (t: ThreadDetail) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const attempt = (n: number) => {
    if (stopped || n >= RETRY_SAVED_MS.length) return;
    timer = setTimeout(() => {
      loadThread(id)
        .then((t) => (t.saved ? attempt(n + 1) : !stopped && onFresh(t)))
        .catch(() => attempt(n + 1));
    }, RETRY_SAVED_MS[n]);
  };
  attempt(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

function loadThread(id: string): Promise<ThreadDetail> {
  let p = loading.get(id);
  if (!p) {
    p = api<ThreadDetail>(`/api/threads/${id}`).finally(() => loading.delete(id));
    loading.set(id, p);
  }
  return p;
}

/** A card further back in the fan (D71: the next one is a whole SwipeCard), in its brand colour. */
function PeekCard({ item }: { item: FeedItem }) {
  const brand = useBrandColor(item.from?.email, item.from?.name);
  return (
    <div
      aria-hidden
      className="absolute inset-0 overflow-hidden rounded-[1.75rem] shadow-card"
      style={{ backgroundImage: coverOf(item) }}
    >
      <BrandLayer brand={brand} />
      <div className="absolute inset-0 bg-black/30" />
    </div>
  );
}

function CardStack({
  items,
  cache,
  epoch,
  onDone,
  onLater,
  onOpen,
  onUnsubscribed,
  onError,
  onScrolled,
  onReply,
  leftLabel = "To-do",
}: {
  /** D126: what a left swipe does here ("Inbox" on a card opened from To-do). */
  leftLabel?: string;
  /** D118: reply to the top card (the alien button in its row). */
  onReply: (i: FeedItem) => void;
  items: FeedItem[];
  cache: Map<string, ThreadDetail>;
  epoch: number;
  onDone: (i: FeedItem) => boolean | void;
  onLater: (i: FeedItem) => boolean | void;
  onOpen: (i: FeedItem) => void;
  onUnsubscribed: (i: FeedItem) => void;
  onError: (e: unknown) => void;
  onScrolled?: (scrolled: boolean) => void;
}) {
  // D77: four cards make the fan: the top one, then two leaning out on the right and one on the left.
  const visible = items.slice(0, 4);
  // D70: the next cards' logos and colours are ready before they come up.
  const upcoming = items.slice(0, 10).map((i) => `${i.from?.email ?? ""}\n${i.from?.name ?? ""}`).join("\n");
  useEffect(() => {
    prefetchSenders(items.slice(0, 10).map((i) => ({ email: i.from?.email, name: i.from?.name })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `upcoming` stands for these senders
  }, [upcoming]);
  const { unsub, run } = useUnsubscribe(items, onUnsubscribed, onError);
  // D71: only the first card rises in; the ones after are already in place under it.
  const [firstId] = useState(() => items[0]?.id);
  return (
    <div className="flex flex-1 flex-col items-center">
      {/* D77: a fanned deck on PC, narrower than the area so the cards behind show on both sides.
          D79: on phones one card fills the screen and the next one waits straight under it. */}
      <div data-deck className={`relative w-full sm:w-[86%] sm:max-w-[36rem] ${DECK_HEIGHT}`}>
        {visible
          .map((item, depth) => ({ item, depth }))
          .reverse()
          .map(({ item, depth }) => (
            // Each card keeps its wrapper as it moves up the deck, so it glides to its new place.
            <div key={item.id} aria-hidden={depth > 1 || undefined} className="absolute inset-0 sm:[transform:var(--fan)]" style={fanVars(stackStyle(depth))}>
              {depth <= 1 ? (
                <SwipeCard behind={depth === 1} enter={item.id === firstId} item={item} cache={cache} epoch={epoch} onDone={onDone} onLater={onLater} onOpen={onOpen} unsub={unsub[item.id]} onUnsubscribe={run} onUnsubscribed={onUnsubscribed} onError={onError} onScrolled={depth === 0 ? onScrolled : undefined} onReply={onReply} leftLabel={leftLabel} />
              ) : (
                <PeekCard item={item} />
              )}
            </div>
          ))}
      </div>
      <ShortcutLegend className="mt-6" left={leftLabel.toLowerCase()} />
    </div>
  );
}

// --- unsubscribe from the card (M9, D68) ------------------------------------------------

type UnsubState = { kind: "none" } | { kind: "ready"; method: "one_click" | "mailto" | "link"; url?: string } | { kind: "working" } | { kind: "failed" };

/** Results kept for the session, so a card coming back (undo) doesn't ask again. */
const unsubKnown = new Map<string, UnsubState>();

/**
 * Which cards offer unsubscribe: the top card and the next few, asked in one request (D68) as
 * soon as they're near the top, so the button is there by the time the card is.
 */
function useUnsubscribe(items: FeedItem[], onUnsubscribed: (i: FeedItem) => void, onError: (e: unknown) => void) {
  const [unsub, setUnsub] = useState<Record<string, UnsubState>>(() => Object.fromEntries(unsubKnown));
  const asked = useRef(new Set<string>(unsubKnown.keys()));
  const aheadKey = items
    .slice(0, 8)
    .map((i) => i.id)
    .join(",");
  useEffect(() => {
    const todo = (aheadKey ? aheadKey.split(",") : []).filter((id) => !asked.current.has(id));
    if (todo.length === 0) return;
    todo.forEach((id) => asked.current.add(id));
    void (async () => {
      try {
        const { results } = await api<{ results: Record<string, { method: "one_click" | "mailto" | "link" | null; url?: string }> }>("/api/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ threadIds: todo }),
        });
        const next: Record<string, UnsubState> = {};
        for (const id of todo) {
          const r = results[id];
          next[id] = r?.method ? { kind: "ready", method: r.method, url: r.url } : { kind: "none" };
          unsubKnown.set(id, next[id]);
        }
        setUnsub((s) => ({ ...s, ...next }));
      } catch (err) {
        // Not answered: ask again next time these cards come up.
        todo.forEach((id) => asked.current.delete(id));
        if (err instanceof ApiError && err.status === 401) onError(err);
      }
    })();
  }, [aheadKey, onError]);

  const set = (id: string, v: UnsubState) => {
    unsubKnown.set(id, v);
    setUnsub((s) => ({ ...s, [id]: v }));
  };
  const run = async (item: FeedItem) => {
    set(item.id, { kind: "working" });
    try {
      const r = await api<{ method: string; done: boolean; url?: string }>(`/api/threads/${item.id}/unsubscribe`, { method: "POST" });
      if (r.done) onUnsubscribed(item);
      else set(item.id, r.url ? { kind: "ready", method: "link", url: r.url } : { kind: "failed" });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onError(err);
      set(item.id, { kind: "failed" });
    }
  };
  return { unsub, run };
}

/** A small frosted button at the top of the card, only when the email offers unsubscribe. */
function UnsubscribePill({ item, state, onRun, onOpened, light = false }: { item: FeedItem; state: UnsubState | undefined; onRun: (i: FeedItem) => void; onOpened: (i: FeedItem) => void; light?: boolean }) {
  if (!state || state.kind === "none") return null;
  const cls = `rounded-full px-3 py-1 text-xs font-bold ring-1 backdrop-blur-md transition active:scale-95 ${
    light ? "bg-black/[0.06] text-zinc-900 ring-black/15 hover:bg-black/10" : "bg-white/15 text-white ring-white/30 hover:bg-white/25"
  }`;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (state.kind === "working") return <span className={`${cls} opacity-70`}>Unsubscribing…</span>;
  if (state.kind === "failed") return <span className={`${cls} opacity-80`}>Didn&apos;t work</span>;
  if (state.method === "link" && state.url) {
    return (
      <a
        href={state.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        referrerPolicy="no-referrer"
        onPointerDown={stop}
        onClick={(e) => {
          stop(e);
          onOpened(item);
        }}
        title="Opens the sender's unsubscribe page"
        className={cls}
      >
        Unsubscribe ↗
      </a>
    );
  }
  return (
    <button
      onPointerDown={stop}
      onClick={(e) => {
        stop(e);
        onRun(item);
      }}
      title="Stop getting these emails"
      className={cls}
    >
      Unsubscribe
    </button>
  );
}

function SwipeCard({
  item,
  cache,
  epoch,
  onDone,
  onLater,
  onOpen,
  unsub,
  onUnsubscribe,
  onUnsubscribed,
  onError,
  enter = true,
  behind = false,
  onScrolled,
  onReply,
  leftLabel = "To-do",
}: {
  leftLabel?: string;
  onReply: (i: FeedItem) => void;
  /** D99: tells the phone bar when the email has scrolled up under it (top card only). */
  onScrolled?: (scrolled: boolean) => void;
  /** Rise in on arrival (the first card only; later ones are already in place). */
  enter?: boolean;
  /**
   * D71: the next card, waiting under the top one: whole (logo, name, subject), so the page turn
   * reveals exactly what comes next, and the same card then becomes the top one without a swap.
   */
  behind?: boolean;
  item: FeedItem;
  cache: Map<string, ThreadDetail>;
  epoch: number;
  onDone: (i: FeedItem) => boolean | void;
  onLater: (i: FeedItem) => boolean | void;
  onOpen: (i: FeedItem) => void;
  unsub: UnsubState | undefined;
  onUnsubscribe: (i: FeedItem) => void;
  onUnsubscribed: (i: FeedItem) => void;
  onError: (e: unknown) => void;
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // D77: the card's width, taken when a drag starts (how far it leans depends on it).
  const [width, setWidth] = useState(360);
  const cardRef = useRef<HTMLElement>(null);
  // D69: a company's card takes its brand colour (dark text on light ones like Snapchat yellow).
  const brand = useBrandColor(item.from?.email, item.from?.name);
  const light = brand?.light ?? false;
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
  const [hint, dismissHint] = useOnce("evok:swipe-hint");
  // D99: whether this card told the bar it's scrolled; undone when the card goes or moves back.
  const reported = useRef(false);
  const report = (s: boolean) => {
    if (!onScrolled || reported.current === s) return;
    reported.current = s;
    onScrolled(s);
  };
  useEffect(
    () => () => {
      if (reported.current) onScrolled?.(false);
      reported.current = false;
    },
    [onScrolled],
  );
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
    let stopRetry = () => {};
    loadThread(item.id)
      .then((t) => {
        cache.set(item.id, t);
        if (cancelled) return;
        loaded.current = epoch;
        setFailed(false);
        setThread(t);
        // D117: the saved copy (Gmail busy): keep asking for the whole email while the card is up.
        if (t.saved)
          stopRetry = retrySaved(item.id, (fresh) => {
            cache.set(item.id, fresh);
            if (!cancelled) setThread(fresh);
          });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onError(err);
        else setFailed(true);
      });
    return () => {
      cancelled = true;
      stopRetry();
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
    if (cardRef.current) setWidth(cardRef.current.offsetWidth);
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
    fly(dir);
  };

  /** Send the card off: right (1) is done, left (-1) is To-do. A swipe or a button (D99). */
  const fly = (dir: 1 | -1) => {
    if (leaving) return;
    if (hint) dismissHint();
    if (cardRef.current) setWidth(cardRef.current.offsetWidth);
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
    }, TURNED_AWAY_MS);
  };

  const readEmail = () => emailTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const name = senderName(item);
  const turn = cardTilt(dx, { width, dragging, leaving });
  // D77: the next card swings in from the fan and brightens as this one is dragged away (read
  // through --turn on the deck, no re-render).
  useLayoutEffect(() => {
    if (behind) return;
    const stack = cardRef.current?.closest<HTMLElement>("[data-deck]");
    stack?.style.setProperty("--turn", String(turn.turn));
    return () => stack?.style.setProperty("--turn", "0");
  }, [turn.turn, behind]);
  return (
    <article
      ref={cardRef}
      aria-hidden={behind || undefined}
      inert={behind || undefined}
      tabIndex={0}
      aria-label={`${name}: ${item.subject ?? "no subject"}. Scroll down to read the full email. Swipe right for done, left for to-do.`}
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
      className={`absolute inset-0 ${enter && !behind ? "animate-enter" : ""} ${behind ? "pointer-events-none" : ""} touch-pan-y select-none overflow-hidden bg-white text-white outline-none focus-visible:ring-4 sm:rounded-[1.75rem] sm:shadow-[0_30px_60px_-24px_rgb(10_10_11/0.55)] sm:ring-1 sm:ring-black/5 focus-visible:ring-cherry/50 dark:bg-zinc-950 sm:dark:shadow-[0_30px_60px_-24px_rgb(0_0_0/0.9)] sm:dark:ring-white/10`}
      // Behind: its place in the stack is on the wrapper (stackStyle); it brightens as the top card goes.
      style={behind ? undefined : turn.card}
    >
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 z-20 ${behind ? "bg-black" : ""}`}
        style={behind ? { opacity: "calc(0.3 * (1 - var(--turn, 0)))" } : undefined}
      />
      {/* No words or tint while swiping (D67): the card just follows the finger. */}
      {/* D70: no bounce past either end, which showed a white gap above the cover or below the email. */}
      <div ref={scroller} onScroll={(e) => {
          const el = e.currentTarget;
          setScrolled(el.scrollTop > 40);
          report(el.scrollTop > el.clientHeight * 0.55);
        }} className="h-full touch-pan-y overflow-y-auto overflow-x-hidden overscroll-none [scrollbar-width:none]">
        {/* The cover: sender, subject and Evok's summary, like a profile photo */}
        <div className="relative flex h-full min-h-[22rem] flex-col overflow-hidden" style={{ backgroundImage: coverOf(item) }}>
          <BrandLayer brand={brand} />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_55%_at_50%_28%,rgb(255_255_255/0.16),transparent_70%)]" />
          <div aria-hidden className={`pointer-events-none absolute -right-6 -top-10 select-none text-[13rem] font-black leading-none tracking-[-0.08em] ${light ? "text-black/[0.05]" : "text-white/[0.06]"}`}>
            {initials(name)}
          </div>

          <div className={`relative flex items-center justify-between px-5 pt-[calc(env(safe-area-inset-top)+4.25rem)] sm:pt-4 text-sm font-semibold ${light ? "text-zinc-900/80" : "text-white/85"}`}>
            <span className="flex items-center gap-2">
              {item.unread && <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-extrabold uppercase tracking-wide ${light ? "bg-cherry text-white" : "bg-white text-cherry"}`}>New</span>}
                          </span>
            <span className="flex items-center gap-2">
              <UnsubscribePill item={item} state={unsub} onRun={onUnsubscribe} onOpened={onUnsubscribed} light={light} />
              <span>{formatDate(item.lastMessageAt)}</span>
            </span>
          </div>

          <button onClick={() => !moved.current && readEmail()} aria-label="Read the full email" className="relative flex min-h-0 flex-1 flex-col items-center justify-center pb-2 pt-4">
            <SenderAvatar
              name={name}
              email={item.from?.email}
              max={2}
              className={`h-28 w-28 bg-white/12 text-[2.6rem] font-black tracking-[-0.04em] shadow-[0_24px_60px_-18px_rgb(0_0_0/0.6)] ring-[6px] backdrop-blur-sm sm:h-32 sm:w-32 sm:text-5xl ${light ? "ring-black/[0.06]" : "ring-white/20"}`}
              logoClassName="bg-white"
            />
            <WhyHere item={item} thread={thread} light={light} />
          </button>

          {/* Name, subject and summary on a dark fade; room below for the tab bar. D118: in the
              card's own layout, so the logo above centres in exactly the space that is left. */}
          <div className="relative -mt-10 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-5 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] pt-16 sm:pb-6">
            <RankBadges item={item} onDark hideDue />
            <div className="mt-3 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[1.85rem] font-extrabold leading-tight tracking-[-0.035em]">{name}</p>
                <h2 className="mt-1 line-clamp-2 text-lg font-semibold leading-snug text-white/95">{item.subject ?? "(no subject)"}</h2>
              </div>
              <span className="mb-1 flex shrink-0 items-center gap-2">
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(item);
                }}
                aria-label="Open email"
                title="Open (↵)"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-ink shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 20 20 4M9 4h11v11" />
                </svg>
              </button>
              </span>
            </div>
            <p className="mt-2 line-clamp-2 text-[0.9375rem] leading-snug text-white/75">{item.rank?.summary || item.preview || "No preview available."}</p>
            {!behind && (
              <>
                {hint && (
                  <p aria-hidden className="mt-3 flex items-center justify-center gap-2 text-xs font-semibold text-white/80 sm:hidden">
                    <span className="animate-[nudge-left_1.6s_ease-in-out_infinite]">←</span> Swipe for {leftLabel} or Done <span className="animate-[nudge-right_1.6s_ease-in-out_infinite]">→</span>
                  </p>
                )}
                <div className="mt-3 grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      fly(-1);
                    }}
                    title={`${leftLabel} (←)`}
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-white/15 text-sm font-bold text-white ring-1 ring-white/25 backdrop-blur-md transition hover:bg-white/25 active:scale-[0.97]"
                  >
                    <span aria-hidden>←</span> {leftLabel}
                  </button>
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      fly(1);
                    }}
                    title="Done (→)"
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-white text-sm font-bold text-ink shadow-lg transition hover:bg-zinc-100 active:scale-[0.97]"
                  >
                    Done <span aria-hidden>→</span>
                  </button>
                  {/* D118: the alien is the card's own Reply button, in the row, never over the card. */}
                  <AlienButton label="Reply" mood={(item.rank?.score ?? 0) >= 85 ? "surprised" : "idle"} onClick={() => onReply(item)} />
                </div>
              </>
            )}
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
        <div ref={emailTop} className={`relative bg-white pb-[calc(env(safe-area-inset-bottom)+8rem)] text-ink sm:pb-24 dark:bg-zinc-950 dark:text-zinc-100 ${dragging ? "select-none" : "select-text"}`}>
          <div>
            {thread ? (
              <MessageList messages={thread.messages} still />
            ) : failed ? (
              <p className="px-4 py-10 text-center text-sm text-zinc-500">Couldn&apos;t load the full email. Check your connection.</p>
            ) : (
              <div aria-label="Loading email" className="mx-4 space-y-3 py-2">
                {[92, 100, 76, 60].map((w) => (
                  <div key={w} className="skeleton h-3 rounded-full" style={{ width: `${w}%` }} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

const CLIP = "m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7L10.2 17a1.7 1.7 0 0 1-2.4-2.4L15 7.5";

/**
 * D99: why this card is here, under the sender: when it's due, the file it brings and
 * how long the conversation is. Nothing shows when there's nothing to say.
 */
function WhyHere({ item, thread, light }: { item: FeedItem; thread: ThreadDetail | null; light: boolean }) {
  const files = thread?.messages.flatMap((m) => m.attachments ?? []) ?? [];
  const chips: { text: string; file?: boolean }[] = [];
  if (item.rank?.dueDate) chips.push({ text: dueText(item.rank.dueDate) });
  if (files.length > 0) chips.push({ text: `${files[0].name}${files.length > 1 ? ` +${files.length - 1}` : ""}`, file: true });
  if (item.messageCount > 1) chips.push({ text: `${item.messageCount} messages` });
  if (item.lastFromYou) chips.push({ text: "Waiting on them" });
  if (chips.length === 0) return null;
  // D119: the heading only earns its place over two or more reasons; one reason stands alone, a size up.
  const shown = chips.slice(0, 3);
  const one = shown.length === 1;
  return (
    <span className="mt-5 flex max-w-[88%] flex-col items-center gap-2">
      {!one && <span className={`text-[0.625rem] font-extrabold uppercase tracking-[0.14em] ${light ? "text-black/50" : "text-white/60"}`}>Why it&apos;s here</span>}
      <span className="flex flex-wrap justify-center gap-1.5">
        {shown.map((c) => (
          <span key={c.text} className={`flex max-w-[14rem] items-center gap-1 rounded-full font-semibold ${one ? "px-4 py-2 text-sm" : "px-3 py-1.5 text-xs"} ring-1 backdrop-blur-md ${light ? "bg-black/[0.06] text-zinc-900 ring-black/10" : "bg-white/15 text-white ring-white/25"}`}>
            {c.file && (
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-label="File">
                <path d={CLIP} />
              </svg>
            )}
            <span className="truncate">{c.text}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

const CATEGORY_LABEL = { action: "Action", reply: "Reply", fyi: "FYI", promo: "Promo" } as const;

export function priorityOf(score: number): { label: string; className: string } {
  if (score >= 70) return { label: "High", className: "bg-cherry/12 text-cherry-deep dark:bg-cherry/20 dark:text-cherry" };
  if (score >= LOW_PRIORITY_BELOW) return { label: "Normal", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" };
  return { label: "Low", className: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" };
}

/** D119: a due date in words, counted from today: "Due today", "Due tomorrow", "Overdue · Thu, Dec 31". */
export function dueText(date: string, now = new Date()): string {
  const due = new Date(`${date}T12:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return `Overdue · ${formatDue(date)}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due ${formatDue(date)}`;
}

function formatDue(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

const chip = "rounded-full border px-2.5 py-1 text-[0.6875rem] font-extrabold uppercase tracking-wide";

function RankBadges({ item, onDark = false, hideDue = false }: { item: FeedItem; onDark?: boolean; hideDue?: boolean }) {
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
      {r.dueDate && !hideDue && <span className={`${chip} ${onDark ? "border-white bg-white text-ink" : "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink"}`}>Due {formatDue(r.dueDate)}</span>}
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
  tasks,
  inbox,
  onToggleTask,
  onOpenTask,
  onOpen,
  onMoveToInbox,
}: {
  items: FeedItem[] | null;
  tasks: TaskItem[];
  inbox: FeedItem[];
  onToggleTask: (t: TaskItem) => void;
  onOpenTask: (t: TaskItem) => void;
  onOpen: (i: FeedItem) => void;
  onMoveToInbox: (i: FeedItem) => void;
}) {
  const [now] = useState(() => new Date());
  const sections = useMemo(() => (items ? buildTimeline(tasks, items, now) : []), [tasks, items, now]);
  // D115: skeleton rows while the list loads, in place of "Loading…".
  if (items === null)
    return (
      <div aria-label="Loading To-do" className="space-y-2 pt-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-[4.5rem] rounded-2xl" />
        ))}
      </div>
    );
  // D89: the calendar of what's due. D111: beside the timeline on PC, above it on phones.
  const calendar = <TodoCalendar tasks={tasks} later={items} inbox={inbox} onToggleTask={onToggleTask} onOpenTask={onOpenTask} onOpen={onOpen} />;
  if (items.length === 0 && tasks.length === 0)
    return (
      <div className="mb-8 animate-rise pt-4">
        {calendar}
      <Centered>
        <span aria-hidden className="grid h-14 w-14 place-items-center rounded-2xl bg-white text-cherry shadow-sm ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:ring-zinc-800">
          {TAB_ICONS.later}
        </span>
        <p className="mt-5 text-[1.6rem] font-semibold tracking-[-0.025em]">Your To-do is clear</p>
        <p className="mt-2 max-w-xs text-[0.9375rem] leading-relaxed text-zinc-500 dark:text-zinc-400">Swipe a card left to keep it here. Things your email asks you to do show up here too.</p>
      </Centered>
      </div>
    );
  const sum = summarize(sections, now);
  const week = firstWeekSection(sections, now);
  // D111: one count line; each part jumps to its day. D119: a part with nothing in it isn't shown.
  const parts = ([
    { label: "Overdue", n: sum.overdue, to: "overdue", hot: true },
    { label: "Today", n: sum.today, to: "today", hot: true },
    { label: "Tomorrow", n: sum.tomorrow, to: "tomorrow" },
    { label: "This week", n: sum.week, to: week },
  ] as { label: string; n: number; to: string | null; hot?: boolean }[]).filter((p) => p.n > 0);
  const jump = (id: string) => document.getElementById(`todo-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="mb-8 animate-rise">
      <header className="mb-6 pt-1 lg:mb-8">
        <h1 className="text-[1.9rem] font-bold leading-tight tracking-[-0.025em] sm:text-[2.25rem]">To-do</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1 text-[0.875rem] text-zinc-500 tabular-nums dark:text-zinc-400">
          {parts.map((p, i) => (
            <span key={p.label} className="flex items-center gap-x-1">
              {i > 0 && <span aria-hidden className="px-0.5 text-zinc-300 dark:text-zinc-600">·</span>}
              <button
                disabled={!p.to}
                onClick={() => p.to && jump(p.to)}
                className={`rounded-md px-1 py-0.5 transition enabled:hover:bg-zinc-100 enabled:hover:text-ink disabled:cursor-default dark:enabled:hover:bg-zinc-900 dark:enabled:hover:text-white ${p.hot ? "font-semibold text-cherry-deep dark:text-[#ff4d6d]" : ""}`}
              >
                {p.label} <span className="font-semibold">{p.n}</span>
              </button>
            </span>
          ))}
        </p>
      </header>
      <div className="lg:grid lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)] lg:items-start lg:gap-10">
        <div className="lg:sticky lg:top-8">{calendar}</div>
        <TodoTimeline sections={sections} onToggle={onToggleTask} onOpenTask={onOpenTask} onOpen={onOpen} onMoveToInbox={onMoveToInbox} />
      </div>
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
  onUnsubscribed,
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
  onUnsubscribed: (i: FeedItem) => void;
  onError: (e: unknown) => void;
}) {
  const [thread, setThread] = useState<ThreadDetail | null>(() => cache.get(item.id) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let stopRetry = () => {};
    loadThread(item.id)
      .then((t) => {
        cache.set(item.id, t);
        if (!cancelled) setThread(t);
        // D116, D117: this is the saved copy (Gmail was slow or busy): keep asking for the whole email.
        if (t.saved)
          stopRetry = retrySaved(item.id, (fresh) => {
            cache.set(item.id, fresh);
            if (!cancelled) setThread(fresh);
          });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onError(err);
        else setFailed(true);
      });
    return () => {
      cancelled = true;
      stopRetry();
    };
  }, [item.id, cache, onError]);

  return (
    <FullEmail
      subject={thread?.subject ?? item.subject}
      messages={thread?.messages ?? null}
      failed={failed}
      onClose={onClose}
      sender={senderName(item)}
      meta={
        <div className="flex flex-wrap items-center gap-1.5">
          <RankBadges item={item} />
          {item.messageCount > 1 && <span className={`${chip} border-transparent bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300`}>{item.messageCount} messages</span>}
        </div>
      }
      bottomBar={
          <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] left-4 right-4 z-20 flex gap-1.5 rounded-full bg-white/85 p-1.5 shadow-[0_14px_34px_-14px_rgb(10_10_11/0.4)] ring-1 ring-black/5 backdrop-blur-xl sm:hidden dark:bg-zinc-900/85 dark:ring-white/10">
            {/* D118: the alien lives in the bar as Reply, instead of floating over the email. */}
            <button onClick={onReply} className="flex h-11 flex-1 items-center justify-center gap-1 rounded-full bg-zinc-100 pr-2 text-sm font-bold text-ink active:scale-[0.97] dark:bg-zinc-800 dark:text-white">
              <Alien mood="idle" className="alien-solo h-8 w-8 text-cherry" />
              Reply
            </button>
            {inInbox && (
              <>
                <button onClick={onLater} className="h-11 flex-1 rounded-full bg-zinc-100 text-sm font-bold active:scale-[0.97] dark:bg-zinc-800">
                  <span aria-hidden>← </span>To-do
                </button>
                <button onClick={onDone} className="h-11 flex-1 rounded-full bg-cherry text-sm font-bold text-white active:scale-[0.97]">
                  Done<span aria-hidden> →</span>
                </button>
              </>
            )}
          </div>
      }
      // Swipe the opened email like the card (D64): right Done, left Later.
      onSwipeRight={inInbox ? onDone : undefined}
      onSwipeLeft={inInbox ? onLater : undefined}
      actions={
        <>
        <button onClick={onReply} title="Reply (R)" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-[0.9375rem] font-semibold text-zinc-700 hover:bg-zinc-100 sm:inline-flex dark:text-zinc-200 dark:hover:bg-zinc-900">
          Reply <span className="kbd">R</span>
        </button>
        {/* Only where a mouse or trackpad is present (not on phones or plain tablets): a mouse can't
            swipe, so Later and Done sit here with their keys. Touch swipes (D66). */}
        {inInbox && (
          <>
            <button onClick={onLater} title="To-do (←)" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-[0.9375rem] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900 [@media(any-pointer:fine)]:inline-flex">
              To-do <span className="kbd">←</span>
            </button>
            <button onClick={onDone} title="Done (→)" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-[0.9375rem] font-semibold text-cherry hover:bg-cherry/10 [@media(any-pointer:fine)]:inline-flex">
              Done <span className="kbd">→</span>
            </button>
          </>
        )}
        <EmailMenu
          item={item}
          onRank={onRank}
          onUnsubscribed={(i) => {
            onUnsubscribed(i);
            onClose();
          }}
        />
        </>
      }
    >
      {thread && <EmailEnd messages={thread.messages} summary={item.rank?.summary} />}
    </FullEmail>
  );
}

/**
 * D119: a short email no longer ends in a blank page: Evok's one-line take, then a quiet end mark.
 * Long emails and threads end as they are (there is no empty space to fill).
 */
function EmailEnd({ messages, summary }: { messages: ThreadDetail["messages"]; summary?: string | null }) {
  if (!isShortEmail(messages)) return null;
  return (
    <div className="mt-6 space-y-5 sm:mt-8">
      {summary && (
        <div className="flex items-start gap-3 rounded-2xl bg-zinc-100/80 px-4 py-3.5 dark:bg-zinc-900">
          <Alien mood="idle" className="alien-solo mt-0.5 h-7 w-7 shrink-0 text-cherry" />
          <p className="min-w-0 text-[0.9375rem] leading-snug text-zinc-700 dark:text-zinc-300">
            <span className="block text-[0.6875rem] font-extrabold uppercase tracking-[0.12em] text-zinc-400">In short</span>
            {summary}
          </p>
        </div>
      )}
      <p aria-hidden className="flex items-center gap-3 text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-zinc-300 dark:text-zinc-700">
        <span className="h-px flex-1 bg-current" />
        End of email
        <span className="h-px flex-1 bg-current" />
      </p>
    </div>
  );
}

/** One message with under about 600 characters of text (tags left out for HTML). */
export function isShortEmail(messages: { text: string | null; html: string | null }[]): boolean {
  if (messages.length !== 1) return false;
  const m = messages[0];
  const text = m.text ?? (m.html ? m.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ") : "");
  return text.replace(/\s+/g, " ").trim().length < 600;
}

/**
 * D100: the opened email's "⋯" menu: correct the priority, and unsubscribe when the
 * email offers it (as found for the card, D68).
 */
function EmailMenu({ item, onRank, onUnsubscribed }: { item: FeedItem; onRank: (score: number | null) => void; onUnsubscribed: (i: FeedItem) => void }) {
  const [open, setOpen] = useState(false);
  const [unsub, setUnsub] = useState<UnsubState | undefined>(() => unsubKnown.get(item.id));
  // Esc closes the menu first, not the whole email (the email's own Esc listens on window).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  const run = async () => {
    setUnsub({ kind: "working" });
    try {
      const r = await api<{ method: string; done: boolean; url?: string }>(`/api/threads/${item.id}/unsubscribe`, { method: "POST" });
      if (r.done) return onUnsubscribed(item);
      const next: UnsubState = r.url ? { kind: "ready", method: "link", url: r.url } : { kind: "failed" };
      unsubKnown.set(item.id, next);
      setUnsub(next);
    } catch {
      setUnsub({ kind: "failed" });
    }
  };
  const row = "flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800";
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label="More" aria-expanded={open} title="More" className="grid h-10 w-10 place-items-center rounded-full text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <>
          <button aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 top-12 z-50 w-64 rounded-2xl border border-zinc-200/80 bg-white p-1.5 shadow-[0_20px_50px_-20px_rgb(10_10_11/0.45)] dark:border-zinc-800 dark:bg-zinc-950">
            <p className="px-3 pb-1 pt-2 text-[0.6875rem] font-bold uppercase tracking-wide text-zinc-500">Change priority</p>
            {PRIORITY_CHOICES.map((c) => {
              const active = item.rank?.corrected && priorityOf(item.rank.score).label === c.label;
              return (
                <button
                  key={c.label}
                  role="menuitemradio"
                  aria-checked={Boolean(active)}
                  onClick={() => {
                    onRank(active ? null : c.score);
                    setOpen(false);
                  }}
                  className={row}
                >
                  {c.label}
                  {active && <span className="text-cherry">✓</span>}
                </button>
              );
            })}
            {unsub && unsub.kind !== "none" && (
              <>
                <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
                {unsub.kind === "ready" && unsub.method === "link" && unsub.url ? (
                  <a role="menuitem" href={unsub.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" onClick={() => onUnsubscribed(item)} className={row}>
                    Unsubscribe <span aria-hidden>↗</span>
                  </a>
                ) : (
                  <button role="menuitem" disabled={unsub.kind === "working"} onClick={() => void run()} className={`${row} disabled:opacity-60`}>
                    {unsub.kind === "working" ? "Unsubscribing…" : unsub.kind === "failed" ? "Unsubscribe didn't work" : "Unsubscribe"}
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const PRIORITY_CHOICES = [
  { label: "High", score: 85 },
  { label: "Normal", score: 50 },
  { label: "Low", score: 15 },
] as const;

// --- phone chrome -------------------------------------------------------------------


type Tab = "inbox" | "later" | "mail" | "search";

/** Rounded line icons shared by the phone tab bar and the PC sidebar (D65, D67). */
const TAB_ICONS: Record<Tab | "new", React.ReactNode> = {
  inbox: <path d="M4 13.5V7.5a3.5 3.5 0 0 1 3.5-3.5h9A3.5 3.5 0 0 1 20 7.5v6M4 13.5v3a3.5 3.5 0 0 0 3.5 3.5h9a3.5 3.5 0 0 0 3.5-3.5v-3M4 13.5h3.6c.5 0 .9.3 1.1.7a3.6 3.6 0 0 0 6.6 0c.2-.4.6-.7 1.1-.7H20" />,
  later: (
    <>
      <circle cx="12" cy="13" r="7.5" />
      <path d="M12 9.5V13l2.4 1.6M4.5 5.5 7 3.5M19.5 5.5 17 3.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3.5" y="9" width="17" height="11" rx="3.2" />
      <path d="M6 5.8h12M8.5 2.8h7M9.5 13.5h5" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4.2 4.2" />
    </>
  ),
  new: (
    <>
      <path d="M12 4H7.5A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5V12" />
      <path d="m17.2 3.8 3 3-7.4 7.4-3.6.6.6-3.6z" />
    </>
  ),
};

const countBadge = (n: number | null, more: boolean) => (n ? `${n > 99 ? "99" : n}${more || n > 99 ? "+" : ""}` : undefined);

/**
 * PC navigation (D67): a calm sidebar. Icons only on small screens (tablets), icons and words on
 * a laptop or bigger. Also holds Compose, today's progress and the account menu.
 */
function Sidebar({
  tab,
  onTab,
  onCompose,
  inboxCount,
  more,
  laterCount,
  pendingCount,
  account,
  where,
  labelCounts,
  onFolder,
  onLabel,
  onInbox,
  onSettings,
}: {
  where: { folder: FolderId; accountId: string | null; label: Category | null };
  labelCounts: Record<Category, number>;
  onFolder: (f: FolderId) => void;
  onLabel: (l: Category) => void;
  onInbox: () => void;
  onSettings: () => void;
  tab: Tab;
  onTab: (t: Tab) => void;
  onCompose: () => void;
  inboxCount: number | null;
  more: boolean;
  laterCount: number;
  pendingCount: number;
  account: React.ReactNode;
}) {
  const items: { id: Tab; label: string; badge?: string }[] = [
    { id: "inbox", label: "Inbox", badge: countBadge(inboxCount, more) },
    { id: "later", label: "To-do", badge: countBadge(laterCount, false) },
    { id: "mail", label: "Mail" },
    { id: "search", label: "Search" },
  ];
  // D102: the phone menu's folders and labels on PC too, and Settings in reach.
  const [moreFolders, setMoreFolders] = useState(false);
  const row = (active: boolean) =>
    `relative flex items-center justify-center gap-3 rounded-2xl px-3 text-[0.9375rem] transition-colors lg:justify-start ${
      active ? "bg-zinc-900/[0.06] font-semibold text-ink dark:bg-white/[0.1] dark:text-white" : "font-medium text-zinc-500 hover:bg-zinc-900/[0.04] hover:text-ink dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-white"
    }`;
  const views = items.filter((t) => t.id !== "mail");
  // The phone menu's order: its first four folders, then the rest as Gmail lists them.
  const rank = (id: FolderId) => (FIRST_FOLDERS.includes(id) ? FIRST_FOLDERS.indexOf(id) : 10 + FOLDERS.findIndex((f) => f.id === id));
  return (
    // Solid, no backdrop blur: a blur would trap the account menu's click-away layer inside the sidebar.
    <aside className="sticky top-0 z-20 hidden h-dvh w-[5.5rem] shrink-0 flex-col border-r border-zinc-200/70 bg-white px-3 py-5 sm:flex lg:w-64 lg:px-4 dark:border-zinc-800/70 dark:bg-zinc-950">
      <div className="flex h-10 items-center justify-center px-1 lg:justify-start lg:px-3">
        <Wordmark className="text-[0.95rem] lg:text-[1.45rem]" />
      </div>
      <button onClick={onCompose} title="Compose" className="btn-cherry mt-6 h-12 w-full gap-2 px-0 text-sm lg:px-4">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {TAB_ICONS.new}
        </svg>
        <span className="hidden lg:inline">Compose</span>
      </button>
      <nav aria-label="Views" className="-mx-1 mt-6 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1 pb-4 [scrollbar-width:thin] [&>*]:shrink-0">
        {views.map((t) => {
          const active = tab === t.id && !(t.id === "inbox" && where.label);
          return (
            <button
              key={t.id}
              onClick={() => (t.id === "inbox" ? onInbox() : onTab(t.id))}
              aria-current={active ? "page" : undefined}
              title={t.label}
              className={`relative flex h-11 items-center justify-center gap-3 rounded-2xl px-3 text-[0.9375rem] transition-colors lg:justify-start ${
                active ? "bg-zinc-900/[0.06] font-semibold text-ink dark:bg-white/[0.1] dark:text-white" : "font-medium text-zinc-500 hover:bg-zinc-900/[0.04] hover:text-ink dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-white"
              }`}
            >
              {active && <span aria-hidden className="absolute left-0 top-1/2 hidden h-6 w-1 -translate-y-1/2 rounded-r-full bg-cherry lg:block" />}
              <span className="relative">
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={active ? 2.1 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {TAB_ICONS[t.id]}
                </svg>
                {t.badge && (
                  <span className="absolute -right-2.5 -top-1.5 min-w-[1.1rem] rounded-full bg-cherry px-1 text-center text-[0.625rem] font-bold leading-[1.1rem] text-white tabular-nums lg:hidden">
                    {t.badge}
                  </span>
                )}
              </span>
              <span className="hidden flex-1 text-left lg:block">{t.label}</span>
              {t.badge && (
                <span className={`hidden text-[0.8125rem] font-semibold tabular-nums lg:block ${t.id === "inbox" ? "rounded-full bg-cherry/10 px-2 py-0.5 text-cherry-deep dark:bg-cherry/20 dark:text-[#ff4d6d]" : "text-zinc-400"}`}>{t.badge}</span>
              )}
            </button>
          );
        })}
                  <>
            <p className="mt-4 hidden px-3 pb-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-zinc-400 lg:block">Mail</p>
            <div aria-hidden className="mx-3 my-2 h-px bg-zinc-200/80 lg:hidden dark:bg-zinc-800" />
            {[...FOLDERS].sort((a, b) => rank(a.id) - rank(b.id)).filter((f) => moreFolders || FIRST_FOLDERS.includes(f.id)).map((f) => {
              const active = tab === "mail" && where.folder === f.id && !where.accountId;
              return (
                <button key={f.id} onClick={() => onFolder(f.id)} aria-current={active ? "page" : undefined} title={f.label} className={`h-9 ${row(active)}`}>
                  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={active ? 2 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    {f.icon}
                  </svg>
                  <span className="hidden flex-1 text-left text-[0.875rem] lg:block">{f.label}</span>
                </button>
              );
            })}
            <button onClick={() => setMoreFolders((m) => !m)} title={moreFolders ? "Show less" : "Show more"} className={`h-9 ${row(false)}`}>
              <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                <path d="M6 12h.01M12 12h.01M18 12h.01" />
              </svg>
              <span className="hidden flex-1 text-left text-[0.875rem] lg:block">{moreFolders ? "Show less" : "Show more"}</span>
            </button>

            <p className="mt-4 hidden px-3 pb-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-zinc-400 lg:block">Labels</p>
            <div aria-hidden className="mx-3 my-2 h-px bg-zinc-200/80 lg:hidden dark:bg-zinc-800" />
            {LABELS.map((l) => {
              const active = tab === "inbox" && where.label === l.id;
              return (
                <button key={l.id} onClick={() => onLabel(l.id)} aria-current={active ? "page" : undefined} title={l.label} className={`h-9 ${row(active)}`}>
                  <span className="grid h-5 w-5 shrink-0 place-items-center">
                    <span className={`h-2.5 w-2.5 rounded-full ${l.dot}`} />
                  </span>
                  <span className="hidden flex-1 text-left text-[0.875rem] lg:block">{l.label}</span>
                  {labelCounts[l.id] > 0 && <span className="hidden text-[0.8125rem] tabular-nums text-zinc-400 lg:block">{labelCounts[l.id]}</span>}
                </button>
              );
            })}
          </>
      </nav>

      <div className="flex flex-col gap-3 pt-3">
        {pendingCount > 0 && (
          <p title="Actions waiting to reach Gmail" className="flex items-center justify-center gap-1.5 text-xs text-zinc-500 lg:justify-start lg:px-3">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cherry" />
            <span className="hidden lg:inline">Syncing {pendingCount}</span>
          </p>
        )}
                  <button onClick={onSettings} title="Settings" className={`h-11 ${row(false)}`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="3" />
              <path d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5z" />
            </svg>
            <span className="hidden flex-1 text-left text-[0.875rem] lg:block">Settings</span>
          </button>
        {account}
      </div>
    </aside>
  );
}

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
    { id: "inbox", label: "Inbox", badge: countBadge(inboxCount, more), icon: TAB_ICONS.inbox },
    { id: "later", label: "To-do", badge: countBadge(laterCount, false), icon: TAB_ICONS.later },
    // D85: Mail left the bottom bar; All Mail and the folders are in the menu at the top left.
    { id: "search", label: "Search", icon: TAB_ICONS.search },
  ];
  const item = (key: string, label: string, icon: React.ReactNode, active: boolean, onClick: () => void, badge?: string) => (
    <button
      key={key}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={label === "New" ? "New email" : label}
      title={label}
      className={`relative z-10 grid place-items-center rounded-full transition-colors duration-300 active:scale-95 ${
        active ? "text-ink dark:text-white" : "text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
      }`}
    >
      <span className="relative">
        <svg viewBox="0 0 24 24" className="h-[1.65rem] w-[1.65rem]" fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {icon}
        </svg>
        {badge && (
          <span className="absolute -right-3.5 -top-2 min-w-[1.15rem] rounded-full bg-cherry px-1 text-center text-[0.625rem] font-bold leading-[1.15rem] text-white tabular-nums shadow-[0_2px_8px_rgb(210_4_45/0.45)] ring-2 ring-white dark:ring-zinc-900">
            {badge}
          </span>
        )}
      </span>
    </button>
  );
  const at = tabs.findIndex((t) => t.id === tab);
  // D110: icons only on a frosted pill with a thick glass rim; the current tab sits on a raised
  // soft pill that slides between tabs. Names stay as aria-labels and tooltips.
  return (
    <nav
      aria-label="Views"
      className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+0.6rem)] z-20 mx-auto max-w-md rounded-full border-[3px] border-white bg-white/[0.88] p-1.5 shadow-[0_20px_44px_-16px_rgb(10_10_11/0.35),0_2px_6px_-2px_rgb(10_10_11/0.08)] backdrop-blur-2xl backdrop-saturate-150 sm:hidden dark:border-white/[0.09] dark:bg-zinc-900/70 dark:shadow-[0_20px_44px_-12px_rgb(0_0_0/0.85)]"
    >
      <div className="relative grid h-[3.7rem] grid-cols-4">
        {at >= 0 && (
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-1/4 rounded-full bg-zinc-100 shadow-[inset_0_1px_0_rgb(255_255_255/0.9),0_6px_14px_-8px_rgb(10_10_11/0.35)] ring-1 ring-black/[0.04] transition-transform duration-500 ease-[cubic-bezier(0.32,1.4,0.5,1)] motion-reduce:transition-none dark:bg-white/[0.11] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08)] dark:ring-white/[0.05]"
            style={{ transform: `translateX(${at * 100}%)` }}
          />
        )}
        {tabs.map((t) => item(t.id, t.label, t.icon, tab === t.id, () => onTab(t.id), t.badge))}
        {item("new", "New", TAB_ICONS.new, false, onCompose)}
      </div>
    </nav>
  );
}


/**
 * D84: shown when Gmail has been refusing an inbox for half an hour or more, so old-looking mail
 * has a reason. Evok catches up by itself once Gmail allows it; the notice can be closed.
 */
function GmailLimitNotice({ accounts }: { accounts: AccountInfo[] }) {
  const [closed, setClosed] = useState(false);
  const limited = accounts.filter((a) => a.gmailLimited).map((a) => a.email);
  if (closed || limited.length === 0) return null;
  return (
    <div
      role="status"
      className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+4rem)] z-40 flex w-[min(92vw,30rem)] -translate-x-1/2 items-start gap-3 rounded-2xl border border-amber-300/60 bg-amber-50/95 px-4 py-3 text-[0.8125rem] leading-snug text-amber-900 shadow-lg backdrop-blur-md sm:top-5 dark:border-amber-400/25 dark:bg-zinc-900/95 dark:text-amber-200"
    >
      <Alien mood="oops" className="-my-0.5 h-6 w-6 shrink-0 text-cherry" />
      <p className="min-w-0 flex-1">
        Gmail is limiting <span className="font-semibold">{limited.join(", ")}</span> for now. New mail will catch up on its own.
      </p>
      <button onClick={() => setClosed(true)} aria-label="Close" className="-mr-1 shrink-0 rounded-full p-1 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-white/10">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}
