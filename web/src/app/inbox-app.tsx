"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedItem, FeedPage } from "@/server/feed";

type Me = { user: { email: string; name: string | null }; account: { backfillCompletedAt: string | null } };

type View =
  | { kind: "loading" }
  | { kind: "signed_out"; error?: string; reauth?: boolean }
  | { kind: "importing"; me: Me; count: number }
  | { kind: "inbox"; me: Me }
  | { kind: "error"; message: string };

const AUTH_ERRORS: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  state_mismatch: "Sign-in expired. Please try again.",
  missing_scope: "Evok needs permission to manage your Gmail. Please tick the Gmail box when you sign in.",
  no_refresh_token: "Google did not grant offline access. Please try again.",
  no_id_token: "Google sign-in failed. Please try again.",
  not_configured: "Google sign-in is not set up on this server yet.",
};

class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? "error");
  }
  return (await res.json()) as T;
}

function toView(err: unknown): View {
  if (err instanceof ApiError && err.code === "google_reauth") return { kind: "signed_out", reauth: true };
  if (err instanceof ApiError && err.status === 401) return { kind: "signed_out" };
  if (err instanceof ApiError && (err.code === "database_not_configured" || err.code === "server_not_configured"))
    return { kind: "error", message: "The server is not fully configured yet." };
  return { kind: "error", message: "Something went wrong. Please try again." };
}

export function InboxApp() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [online, setOnline] = useState(true);

  const start = useCallback(async () => {
    setView({ kind: "loading" });
    try {
      const me = await api<Me>("/api/me");
      if (me.account.backfillCompletedAt) return setView({ kind: "inbox", me });
      let cursor: string | null = null;
      let count = 0;
      setView({ kind: "importing", me, count });
      do {
        const page: { nextCursor: string | null; threadsSynced: number; done: boolean } = await api(
          "/api/sync/backfill",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cursor }) },
        );
        count += page.threadsSynced;
        cursor = page.nextCursor;
        setView({ kind: "importing", me, count });
      } while (cursor);
      setView({ kind: "inbox", me });
    } catch (err) {
      setView(toView(err));
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");
    if (authError) {
      window.history.replaceState(null, "", "/");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the redirect URL
      setView({ kind: "signed_out", error: AUTH_ERRORS[authError] ?? "Sign-in failed. Please try again." });
      return;
    }
    void start();
  }, [start]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setView({ kind: "signed_out" });
  };

  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50 dark:bg-black">
      {!online && (
        <div className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          You are offline. Showing what is already loaded.
        </div>
      )}
      {view.kind === "loading" && <Centered>Loading…</Centered>}
      {view.kind === "signed_out" && <SignIn error={view.error} reauth={view.reauth} />}
      {view.kind === "error" && (
        <Centered>
          <p>{view.message}</p>
          <button onClick={() => void start()} className={buttonClass}>
            Try again
          </button>
        </Centered>
      )}
      {view.kind === "importing" && (
        <Centered>
          <div className="h-1.5 w-56 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div className="h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite] rounded-full bg-zinc-900 dark:bg-zinc-100" />
          </div>
          <p className="font-medium">Importing your last 30 days of mail</p>
          <p className="text-sm text-zinc-500">{view.count} conversations so far</p>
        </Centered>
      )}
      {view.kind === "inbox" && <Inbox me={view.me} onSignOut={signOut} onError={(e) => setView(toView(e))} />}
    </div>
  );
}

const buttonClass =
  "rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">{children}</div>;
}

function SignIn({ error, reauth }: { error?: string; reauth?: boolean }) {
  return (
    <Centered>
      <h1 className="text-4xl font-semibold tracking-tight">Evok</h1>
      <p className="max-w-sm text-zinc-600 dark:text-zinc-400">
        {reauth ? "Your Google login has expired. Sign in again to keep your inbox in sync." : "Clear your inbox in minutes."}
      </p>
      {error && <p className="max-w-sm rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      <a href="/api/auth/google/start" className={buttonClass}>
        Sign in with Google
      </a>
    </Centered>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function Inbox({ me, onSignOut, onError }: { me: Me; onSignOut: () => void; onError: (e: unknown) => void }) {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loaded = useRef(false);

  const load = useCallback(
    async (after: string | null) => {
      try {
        const page = await api<FeedPage>(`/api/feed${after ? `?cursor=${encodeURIComponent(after)}` : ""}`);
        setItems((prev) => (after && prev ? [...prev, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (err) {
        onError(err);
      }
    },
    [onError],
  );

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void load(null);
  }, [load]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <header className="flex items-center justify-between px-5 py-4">
        <span className="text-xl font-semibold tracking-tight">Evok</span>
        <div className="flex items-center gap-3 text-sm text-zinc-500">
          <span className="hidden sm:inline">{me.user.email}</span>
          <button onClick={onSignOut} className="rounded-md px-2 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800">
            Sign out
          </button>
        </div>
      </header>
      {items === null ? (
        <Centered>Loading inbox…</Centered>
      ) : items.length === 0 ? (
        <Centered>
          <p className="text-2xl font-semibold">Inbox clear</p>
          <p className="text-zinc-500">Nothing in your inbox from the last 30 days.</p>
        </Centered>
      ) : (
        <ul className="mx-3 mb-6 divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 px-4 py-3">
              <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${item.unread ? "bg-blue-500" : "bg-transparent"}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`truncate ${item.unread ? "font-semibold" : ""}`}>
                    {item.from.name ?? item.from.email ?? "Unknown sender"}
                    {item.messageCount > 1 && <span className="ml-1 text-xs text-zinc-400">{item.messageCount}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-zinc-500">{formatDate(item.lastMessageAt)}</span>
                </div>
                <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">{item.subject ?? "(no subject)"}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <div className="mb-10 flex justify-center">
          <button
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              await load(cursor);
              setLoadingMore(false);
            }}
            className={buttonClass}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
}
