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
    <div className="flex min-h-full flex-1 flex-col">
      {!online && (
        <div className="bg-warm/15 px-4 py-2 text-center text-sm font-medium text-ink">
          You&apos;re offline. Swipes are saved and sync when you reconnect.
        </div>
      )}
      {view.kind === "loading" && <Centered><p className="text-muted">Loading…</p></Centered>}
      {view.kind === "signed_out" && <SignIn error={view.error} reauth={view.reauth} notice={view.notice} />}
      {view.kind === "error" && (
        <Centered>
          <p className="max-w-xs text-lg font-semibold">{view.message}</p>
          <button onClick={() => void start()} className={buttonClass}>
            Try again
          </button>
        </Centered>
      )}
      {view.kind === "importing" && (
        <Centered>
          <div className="h-2 w-56 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Importing mail">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-ink" />
          </div>
          <p className="text-lg font-semibold">Importing your last 30 days of mail</p>
          <p className="text-sm text-muted">
            {view.count} {view.count === 1 ? "conversation" : "conversations"} so far
          </p>
        </Centered>
      )}
      {view.kind === "inbox" && <Triage me={view.me} onSignOut={signOut} onError={onError} onReauth={onReauth} onDeleted={onDeleted} />}
    </div>
  );
}

const buttonClass =
  "inline-flex items-center justify-center rounded-2xl bg-ink px-6 py-3 text-[15px] font-semibold text-surface hover:opacity-90";

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">{children}</div>;
}

/** Three stacked cards whose left edges show priority, the same device the inbox uses. */
function StackMark() {
  const cards = [
    { fill: 30, color: "var(--cool)", rotate: 7, y: 18 },
    { fill: 55, color: "var(--warm)", rotate: -4, y: 9 },
    { fill: 90, color: "var(--hot)", rotate: 0, y: 0 },
  ];
  return (
    <div aria-hidden className="relative mb-6 h-36 w-56">
      {cards.map((c, i) => (
        <div
          key={i}
          className="absolute inset-x-0 top-0 flex h-28 overflow-hidden rounded-[22px] border border-line bg-surface shadow-[0_10px_30px_-12px_rgb(20_33_61/0.35)]"
          style={{ transform: `translateY(${c.y}px) rotate(${c.rotate}deg)` }}
        >
          <div className="relative w-2.5 bg-sunk">
            <div className="absolute inset-x-0 bottom-0" style={{ height: `${c.fill}%`, background: c.color }} />
          </div>
          <div className="flex flex-1 flex-col gap-2 p-4">
            <div className="h-2 w-16 rounded-full bg-line" />
            <div className="h-3 w-32 rounded-full bg-ink/80" />
            <div className="h-2 w-24 rounded-full bg-line" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SignIn({ error, reauth, notice }: { error?: string; reauth?: boolean; notice?: string }) {
  return (
    <Centered>
      <StackMark />
      <h1 className="text-6xl font-extrabold tracking-[-0.04em]">Evok</h1>
      <p className="max-w-xs text-lg leading-snug text-muted">
        {reauth
          ? "Your Google login has expired. Sign in again to keep your inbox in sync."
          : "Your Gmail, sorted by what matters. Swipe through it in minutes."}
      </p>
      {notice && <p className="max-w-sm rounded-xl bg-ok/12 px-4 py-2.5 text-sm text-ink">{notice}</p>}
      {error && (
        <p role="alert" className="max-w-sm rounded-xl bg-hot/12 px-4 py-2.5 text-sm text-ink">
          {error}
        </p>
      )}
      <a href="/api/auth/google/start" className={`${buttonClass} mt-2`}>
        Sign in with Google
      </a>
      <p className="max-w-xs text-xs text-muted">Evok never sends a reply until you tap Send.</p>
    </Centered>
  );
}
