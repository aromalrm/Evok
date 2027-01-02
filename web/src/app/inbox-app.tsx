"use client";

import { ErrorScreen, PILL } from "./error-screen";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, clearLocalData, Triage, type Me } from "./triage";
import { errorLabel } from "@/lib/api";
import { importStarted } from "./after-import";
import {
  hasOnboarded,
  Importing,
  Tutorial,
  Welcome,
  Wordmark,
} from "./onboarding";

type View =
  | { kind: "loading" }
  | { kind: "signed_out"; error?: string; reauth?: boolean; notice?: string }
  | { kind: "importing"; me: Me; count: number }
  | { kind: "tutorial"; me: Me }
  | { kind: "inbox"; me: Me }
  | { kind: "error"; message: string };

const AUTH_ERRORS: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  state_mismatch: "Sign-in expired. Please try again.",
  missing_scope:
    "Evok needs permission to manage your Gmail. Please tick the Gmail box when you sign in.",
  no_refresh_token: "Google did not grant offline access. Please try again.",
  no_id_token: "Google sign-in failed. Please try again.",
  not_configured: "Google sign-in is not set up on this server yet.",
  account_in_use:
    "That Gmail account is already connected to another Evok account.",
  too_many_accounts:
    "You've connected the most Gmail accounts allowed during the beta.",
  signed_out: "Sign in first, then add another account from Settings.",
};

function toView(err: unknown): View {
  if (err instanceof ApiError && err.code === "google_reauth")
    return { kind: "signed_out", reauth: true };
  if (
    err instanceof ApiError &&
    (err.status === 401 || err.code === "account_not_found")
  )
    return { kind: "signed_out" };
  if (err instanceof ApiError && err.status === 429) {
    return {
      kind: "error",
      message:
        err.code === "ai_cap_reached"
          ? "You've reached today's AI limit. It resets at midnight UTC."
          : "Too many requests. Wait a minute, then try again.",
    };
  }
  if (
    err instanceof ApiError &&
    (err.code === "database_not_configured" ||
      err.code === "server_not_configured")
  )
    return {
      kind: "error",
      message: "The server is not fully configured yet.",
    };
  return {
    kind: "error",
    message: `Something went wrong on our side. Your mail is safe. (${errorLabel(err)})`,
  };
}

type ImportPage = {
  nextCursor: string | null;
  threadsSynced: number;
  done: boolean;
  accountId?: string | null;
  pendingAccounts?: number;
};

/** One page of the import. When Gmail asks us to slow down, waits and retries the same page (6 times at most). */
async function importPage(
  cursor: string | null,
  accountId: string | null,
): Promise<ImportPage> {
  for (let waits = 0; ; waits++) {
    try {
      return await api<ImportPage>("/api/sync/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cursor, accountId }),
      });
    } catch (err) {
      if (
        !(
          err instanceof ApiError &&
          err.code === "gmail_rate_limited" &&
          waits < 6
        )
      )
        throw err;
      await new Promise((r) =>
        setTimeout(r, Math.min(err.retryAfter ?? 10, 30) * 1000),
      );
    }
  }
}

/** The newest cards, headers and previews only (D57). */
async function firstScreen(): Promise<void> {
  for (let waits = 0; ; waits++) {
    try {
      await api("/api/sync/first", { method: "POST" });
      return;
    } catch (err) {
      if (
        !(
          err instanceof ApiError &&
          err.code === "gmail_rate_limited" &&
          waits < 2
        )
      )
        throw err;
      await new Promise((r) =>
        setTimeout(r, Math.min(err.retryAfter ?? 10, 30) * 1000),
      );
    }
  }
}

/** The full 7-day import of every account that still needs it (M10, D56), one page at a time. */
async function importAll(onProgress?: (count: number) => void): Promise<void> {
  let cursor: string | null = null;
  let accountId: string | null = null;
  let count = 0;
  let more = true;
  while (more) {
    const page = await importPage(cursor, accountId);
    count += page.threadsSynced;
    cursor = page.nextCursor;
    accountId = cursor ? (page.accountId ?? null) : null;
    more = !!cursor || (page.pendingAccounts ?? 0) > 0;
    onProgress?.(count);
  }
}

/**
 * `signedIn` says whether a session cookie came with the request: without one, the landing page
 * renders straight away (on the server too). `footer` is the server-rendered site footer.
 */
export function InboxApp({
  signedIn = true,
  footer,
}: {
  signedIn?: boolean;
  footer?: React.ReactNode;
}) {
  const [view, setView] = useState<View>(
    signedIn ? { kind: "loading" } : { kind: "signed_out" },
  );
  const [online, setOnline] = useState(true);

  const start = useCallback(async () => {
    setView({ kind: "loading" });
    try {
      const me = await api<Me>("/api/me");
      const ready = (m: Me): View =>
        hasOnboarded() ? { kind: "inbox", me: m } : { kind: "tutorial", me: m };
      if (me.account.backfillCompletedAt) return setView(ready(me));
      // D57: show the newest cards within seconds (headers and previews only), then import the
      // last 7 days in full in the background (bodies, AI ranks; days 8-30 follow in the tick, D56).
      const opened = {
        ...me,
        accounts: me.accounts?.map((a) => ({
          ...a,
          backfillCompletedAt:
            a.backfillCompletedAt ?? new Date().toISOString(),
        })),
      };
      setView({ kind: "importing", me, count: 0 });
      try {
        await firstScreen();
      } catch (err) {
        // Without the quick first screen, fall back to importing in front of the user.
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.code === "google_reauth")
        )
          throw err;
        await importAll((count) => setView({ kind: "importing", me, count }));
        return setView(ready(opened));
      }
      const background = importAll();
      importStarted(background);
      setView(ready(opened));
      void background
        // Cards opened from the first screen hold previews only; this tells the inbox to refetch them.
        .then(() => window.dispatchEvent(new Event("evok:imported")))
        .catch((err) =>
          console.warn("background import stopped", errorLabel(err)),
        );
    } catch (err) {
      if (!navigator.onLine) {
        // Offline at startup: show cached cards if we have them.
        if (localStorage.getItem("evok:feed")) {
          return setView({
            kind: "inbox",
            me: {
              user: { email: "", name: null },
              account: { backfillCompletedAt: "cached" },
            },
          });
        }
      }
      setView(toView(err));
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");
    if (params.get("account_added")) window.history.replaceState(null, "", "/");
    if (!signedIn && !authError) return;
    if (authError) {
      window.history.replaceState(null, "", "/");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the redirect URL
      setView({
        kind: "signed_out",
        error:
          (Object.hasOwn(AUTH_ERRORS, authError) && AUTH_ERRORS[authError]) ||
          "Sign-in failed. Please try again.",
      });
      return;
    }
    void start();
  }, [start, signedIn]);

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
  const onReauth = useCallback(
    () => setView({ kind: "signed_out", reauth: true }),
    [],
  );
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
        <div
          role="status"
          className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+4.25rem)] z-30 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-rise rounded-full bg-ink px-4 py-2 text-center text-xs text-paper shadow-float sm:top-20 sm:text-sm dark:bg-zinc-800"
        >
          <span className="mr-2 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-cherry align-middle" />
          <span className="sm:hidden">
            Offline · swipes sync when you&apos;re back
          </span>
          <span className="hidden sm:inline">
            You&apos;re offline. Swipes are saved and sync when you reconnect.
          </span>
        </div>
      )}
      {view.kind === "loading" && (
        <Centered>
          <Wordmark className="animate-pulse text-4xl" />
        </Centered>
      )}
      {view.kind === "signed_out" && (
        <Welcome
          error={view.error}
          reauth={view.reauth}
          notice={view.notice}
          footer={footer}
        />
      )}
      {view.kind === "error" && (
        <div className="fixed inset-0 z-40 flex">
          <ErrorScreen
            code=""
            title="Evok couldn't load."
            message={view.message}
            homeLabel={null}
            action={
              <button onClick={() => void start()} className={PILL}>
                Try again
              </button>
            }
          />
        </div>
      )}
      {view.kind === "importing" && (
        <Importing count={view.count} name={view.me.user.name} />
      )}
      {view.kind === "tutorial" && (
        <Tutorial
          initialTone={view.me.user.tonePreference ?? null}
          onFinish={(tone) => {
            // The tutorial may have been scrolled down to its button; the inbox starts at the top.
            window.scrollTo(0, 0);
            setView({
              kind: "inbox",
              me: {
                ...view.me,
                user: { ...view.me.user, tonePreference: tone },
              },
            });
          }}
        />
      )}
      {view.kind === "inbox" && (
        <Triage
          me={view.me}
          onSignOut={signOut}
          onError={onError}
          onReauth={onReauth}
          onDeleted={onDeleted}
        />
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
      {children}
    </div>
  );
}
