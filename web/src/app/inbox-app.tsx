"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, clearLocalData, Triage, type Me } from "./triage";

type View =
  | { kind: "loading" }
  | { kind: "signed_out"; error?: string; reauth?: boolean; notice?: string }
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

function toView(err: unknown): View {
  if (err instanceof ApiError && err.code === "google_reauth") return { kind: "signed_out", reauth: true };
  if (err instanceof ApiError && (err.status === 401 || err.code === "account_not_found")) return { kind: "signed_out" };
  if (err instanceof ApiError && err.status === 429) {
    return {
      kind: "error",
      message:
        err.code === "ai_cap_reached"
          ? "You've reached today's AI limit. It resets at midnight UTC."
          : "Too many requests. Wait a minute, then try again.",
    };
  }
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
      if (!navigator.onLine) {
        // Offline at startup: show cached cards if we have them.
        if (localStorage.getItem("evok:feed")) {
          return setView({ kind: "inbox", me: { user: { email: "", name: null }, account: { backfillCompletedAt: "cached" } } });
        }
      }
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

  const onError = useCallback((e: unknown) => setView(toView(e)), []);
  const onReauth = useCallback(() => setView({ kind: "signed_out", reauth: true }), []);
  const onDeleted = useCallback(
    (googleRevoked: boolean) =>
      setView({
        kind: "signed_out",
        notice: googleRevoked
          ? "Your account and all its data were deleted, and Google access was revoked."
          : "Your account and all its data were deleted. Google didn't confirm the access removal: remove Evok at myaccount.google.com/permissions.",
      }),
    [],
  );
  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    clearLocalData();
    setView({ kind: "signed_out" });
  }, []);

  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50 dark:bg-black">
      {!online && (
        <div className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          You are offline. Swipes are saved and will sync when you reconnect.
        </div>
      )}
      {view.kind === "loading" && <Centered>Loading…</Centered>}
      {view.kind === "signed_out" && <SignIn error={view.error} reauth={view.reauth} notice={view.notice} />}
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
            <div className="h-full w-1/3 animate-pulse rounded-full bg-zinc-900 dark:bg-zinc-100" />
          </div>
          <p className="font-medium">Importing your last 30 days of mail</p>
          <p className="text-sm text-zinc-500">{view.count} conversations so far</p>
        </Centered>
      )}
      {view.kind === "inbox" && <Triage me={view.me} onSignOut={signOut} onError={onError} onReauth={onReauth} onDeleted={onDeleted} />}
    </div>
  );
}

const buttonClass =
  "rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">{children}</div>;
}

function SignIn({ error, reauth, notice }: { error?: string; reauth?: boolean; notice?: string }) {
  return (
    <Centered>
      <h1 className="text-4xl font-semibold tracking-tight">Evok</h1>
      <p className="max-w-sm text-zinc-600 dark:text-zinc-400">
        {reauth ? "Your Google login has expired. Sign in again to keep your inbox in sync." : "Clear your inbox in minutes."}
      </p>
      {notice && <p className="max-w-sm rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{notice}</p>}
      {error && <p className="max-w-sm rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      <a href="/api/auth/google/start" className={buttonClass}>
        Sign in with Google
      </a>
    </Centered>
  );
}
