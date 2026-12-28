"use client";

import { useEscape } from "./use-escape";
import { useEffect, useRef, useState } from "react";
import { useKeyboardInset } from "@/lib/keyboard";
import { api, ApiError, limitMessage } from "@/lib/api";
import { squarePhoto } from "@/lib/avatar";
import { disablePush, enablePush, pushActive, pushSupported } from "@/lib/push";
import { InstallApp, useInstallMode } from "./install-app";
import { ThemeSwitch } from "./theme-switch";
import type { AccountInfo } from "./triage";

/** Same limit as the server (MAX_ACCOUNTS). */
const MAX_ACCOUNTS = 3;

const THRESHOLDS = [
  { value: 80, label: "High priority only" },
  { value: 70, label: "High and fairly important" },
  { value: 60, label: "Anything above normal" },
];

/** PRD settings screen: accounts, notifications, appearance, voice tone, delete account. */
export function SettingsDialog({
  tone,
  threshold,
  pushKey,
  accounts,
  avatar,
  onAvatar,
  onTone,
  onThreshold,
  onDeleteAccount,
  onClose,
}: {
  tone: string | null;
  threshold: number | null;
  pushKey: string | null;
  accounts: AccountInfo[];
  /** The profile photo and the letter shown without one; null when the server can't store photos. */
  avatar: { url: string | null; initial: string } | null;
  onAvatar: (url: string | null) => void;
  onTone: (t: string | null) => void;
  onThreshold: (t: number | null) => void;
  onDeleteAccount: () => void;
  onClose: () => void;
}) {
  const keyboard = useKeyboardInset();
  const installMode = useInstallMode();
  const [toneText, setToneText] = useState(tone ?? "");
  const [here, setHere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const canPush = !!pushKey && pushSupported();

  useEffect(() => {
    void pushActive().then(setHere);
  }, []);

  const patch = (body: Record<string, unknown>) =>
    api<{ tonePreference: string | null; notifyThreshold: number | null }>("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const fail = (err: unknown) => {
    setError(
      limitMessage(err) ??
        ((err as Error)?.message === "denied"
          ? "Notifications are blocked for this site. Allow them in your browser's site settings, then try again."
          : (err as Error)?.message === "unsupported"
            ? "This browser couldn't turn on push notifications (private windows usually can't). Try a normal Chrome, Edge, Firefox or Safari window."
            : "Couldn't save that. Try again."),
    );
  };

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (on) {
        await enablePush(pushKey!);
        const res = await patch({ notifyThreshold: threshold ?? 80 });
        onThreshold(res.notifyThreshold);
        setHere(true);
      } else {
        await disablePush();
        const res = await patch({ notifyThreshold: null });
        onThreshold(res.notifyThreshold);
        setHere(false);
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const pickThreshold = async (value: number) => {
    setError(null);
    try {
      onThreshold((await patch({ notifyThreshold: value })).notifyThreshold);
    } catch (err) {
      fail(err);
    }
  };

  const saveTone = async () => {
    setError(null);
    try {
      const res = await patch({ tonePreference: toneText.trim() || null });
      onTone(res.tonePreference);
      setSaved("Tone saved");
    } catch (err) {
      fail(err);
    }
  };

  const on = threshold !== null && here === true;

  const photoInput = useRef<HTMLInputElement>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoNote(null);
    try {
      const blob = await squarePhoto(file);
      const res = await api<{ avatarUrl: string | null }>("/api/me/avatar", { method: "PUT", headers: { "Content-Type": blob.type }, body: blob });
      onAvatar(res.avatarUrl);
      setPhotoNote("Photo saved.");
    } catch (err) {
      setPhotoNote(
        limitMessage(err) ??
          (err instanceof ApiError || err instanceof TypeError ? "Couldn't upload that photo. Try again." : "That file isn't a photo Evok can read. Try a JPEG or PNG."),
      );
    } finally {
      setPhotoBusy(false);
      if (photoInput.current) photoInput.current.value = "";
    }
  };

  const removePhoto = async () => {
    setPhotoBusy(true);
    setPhotoNote(null);
    try {
      await api("/api/me/avatar", { method: "DELETE" });
      onAvatar(null);
      setPhotoNote("Photo removed.");
    } catch (err) {
      setPhotoNote(limitMessage(err) ?? "Couldn't remove the photo. Try again.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const disconnect = async (a: AccountInfo) => {
    if (!window.confirm(`Disconnect ${a.email}? Its mail leaves Evok and Google access is revoked. Gmail itself is not changed.`)) return;
    setBusy(true);
    setPhotoNote(null);
    try {
      await api(`/api/accounts/${a.id}`, { method: "DELETE" });
      window.location.reload();
    } catch (err) {
      setPhotoNote(limitMessage(err) ?? "Couldn't disconnect that account. Try again.");
      setBusy(false);
    }
  };

  useEscape(onClose);
  return (
    <div role="dialog" aria-modal aria-label="Settings" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" style={keyboard ? { paddingBottom: keyboard } : undefined}>
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" />
      <div className="relative pb-safe-6 max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain animate-rise rounded-t-[2rem] bg-paper p-6 shadow-float sm:pb-6 sm:rounded-[2rem] dark:bg-zinc-900" style={keyboard ? { maxHeight: `calc(100dvh - ${keyboard}px - 1rem)` } : undefined}>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-4xl leading-none tracking-[-0.04em]">Settings</h2>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Done
          </button>
        </div>

        <InstallApp />

        {avatar && (
          <section className="mt-5">
            <h3 className="text-sm font-medium">Profile photo</h3>
            <div className="mt-2 flex items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full bg-cherry text-2xl font-bold text-white">
                {avatar.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a private, per-user image behind the session
                  <img src={avatar.url} alt="Your profile photo" className="h-full w-full object-cover" />
                ) : (
                  avatar.initial
                )}
              </span>
              <div className="flex flex-wrap gap-2">
                <input ref={photoInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void uploadPhoto(e.target.files?.[0])} />
                <button
                  onClick={() => photoInput.current?.click()}
                  disabled={photoBusy}
                  className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-paper hover:brightness-110 disabled:opacity-50 dark:bg-zinc-100 dark:text-ink"
                >
                  {photoBusy ? "Saving…" : avatar.url ? "Change photo" : "Upload photo"}
                </button>
                {avatar.url && (
                  <button
                    onClick={() => void removePhoto()}
                    disabled={photoBusy}
                    className="rounded-full px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-cherry disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
            <p role="status" className="mt-2 text-xs text-zinc-500">{photoNote ?? "Shown in the round circle at the top. Only you see it."}</p>
          </section>
        )}

        <section className="mt-5">
          <h3 className="text-sm font-medium">Gmail accounts</h3>
          <p className="mt-1 text-xs text-zinc-500">All of them share one stack. Replies go out from the account the email came to.</p>
          <ul className="mt-2 divide-y divide-zinc-200 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {accounts.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{a.email}</span>
                  {!a.backfillCompletedAt && <span className="text-xs text-zinc-500">Importing…</span>}
                </span>
                {accounts.length > 1 && (
                  <button
                    onClick={() => void disconnect(a)}
                    disabled={busy}
                    className="shrink-0 rounded-full px-3 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-cherry disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    Disconnect
                  </button>
                )}
              </li>
            ))}
          </ul>
          {accounts.length < MAX_ACCOUNTS ? (
            <a href="/api/auth/google/start?mode=add" className="btn-ghost mt-3 w-full py-2.5 text-sm">
              + Add another Gmail account
            </a>
          ) : (
            <p className="mt-2 text-xs text-zinc-500">Up to {MAX_ACCOUNTS} accounts during the beta.</p>
          )}
        </section>

        <section className="mt-5">
          <h3 className="text-sm font-medium">Notifications</h3>
          {!canPush ? (
            <p className="mt-1 text-sm text-zinc-500">
              {!pushKey
                ? "Notifications are not set up on the server yet."
                : installMode === "ios"
                  ? "On iPhone, add Evok to your home screen first (above), open it from there, then turn notifications on here."
                  : "This browser doesn't support push notifications."}
            </p>
          ) : (
            <>
              <label className="mt-2 flex items-center justify-between gap-4 text-sm">
                <span>Notify me about important new mail on this device</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label="Notifications"
                  checked={on}
                  disabled={busy || here === null}
                  onChange={(e) => void toggle(e.target.checked)}
                  className="h-5 w-5 accent-zinc-900 dark:accent-zinc-100"
                />
              </label>
              {on && (
                <label className="mt-3 block text-sm">
                  Notify for
                  <select
                    value={threshold ?? 80}
                    onChange={(e) => void pickThreshold(Number(e.target.value))}
                    className="mt-1 w-full rounded-2xl border border-zinc-300 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    {THRESHOLDS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {threshold !== null && here === false && (
                <p className="mt-2 text-xs text-zinc-500">On for your other devices. Turn it on here to get them on this one too.</p>
              )}
            </>
          )}
        </section>

        <section className="mt-6">
          <h3 className="text-sm font-medium">Appearance</h3>
          <p className="mt-1 text-xs text-zinc-500">System follows your phone or computer. Saved on this device.</p>
          <div className="mt-2">
            <ThemeSwitch />
          </div>
        </section>

        <section className="mt-6">
          <h3 className="text-sm font-medium">Reply tone</h3>
          <p className="mt-1 text-xs text-zinc-500">Used when Evok drafts replies, e.g. &ldquo;short and friendly, no exclamation marks&rdquo;.</p>
          <textarea
            value={toneText}
            onChange={(e) => {
              setToneText(e.target.value);
              setSaved(null);
            }}
            maxLength={300}
            rows={2}
            aria-label="Reply tone"
            className="mt-2 w-full rounded-2xl border border-zinc-300 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          <div className="mt-2 flex items-center justify-end gap-3">
            {saved && <span className="text-xs text-zinc-500">{saved}</span>}
            <button onClick={() => void saveTone()} className="btn-ink px-4 py-2">
              Save tone
            </button>
          </div>
        </section>

        {error && <p className="mt-4 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">{error}</p>}

        <section className="mt-6 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <button onClick={onDeleteAccount} className="text-sm font-medium text-red-600 hover:underline">
            Delete account…
          </button>
          <p className="mt-4 flex gap-4 text-xs text-zinc-500">
            <a href="/privacy" target="_blank" className="hover:text-ink hover:underline dark:hover:text-white">Privacy policy</a>
            <a href="/terms" target="_blank" className="hover:text-ink hover:underline dark:hover:text-white">Terms</a>
          </p>
        </section>
      </div>
    </div>
  );
}
