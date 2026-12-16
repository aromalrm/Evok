"use client";

import { useEffect, useState } from "react";
import { api, limitMessage } from "@/lib/api";
import { disablePush, enablePush, pushActive, pushSupported } from "@/lib/push";

const THRESHOLDS = [
  { value: 80, label: "High priority only" },
  { value: 70, label: "High and fairly important" },
  { value: 60, label: "Anything above normal" },
];

/** PRD settings screen: voice tone, notifications, delete account. */
export function SettingsDialog({
  email,
  tone,
  threshold,
  pushKey,
  onTone,
  onThreshold,
  onSignOut,
  onDeleteAccount,
  onClose,
}: {
  email: string;
  tone: string | null;
  threshold: number | null;
  pushKey: string | null;
  onTone: (t: string | null) => void;
  onThreshold: (t: number | null) => void;
  onSignOut: () => void;
  onDeleteAccount: () => void;
  onClose: () => void;
}) {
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

  const field = "w-full rounded-2xl border border-line bg-transparent px-3.5 py-2.5 text-[15px]";
  return (
    <div role="dialog" aria-modal aria-label="Settings" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" />
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-surface p-6 shadow-2xl sm:rounded-[28px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-2xl font-extrabold tracking-[-0.02em]">Settings</h2>
            {email && <p className="truncate text-sm text-muted">{email}</p>}
          </div>
          <button onClick={onClose} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted hover:bg-sunk hover:text-ink">
            Close
          </button>
        </div>

        <section className="mt-6 rounded-2xl bg-sunk p-4">
          <h3 className="font-semibold">Notifications</h3>
          {!canPush ? (
            <p className="mt-1 text-sm text-muted">
              {pushKey ? "This browser doesn't support push notifications." : "Notifications aren't set up on the server yet."}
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
                  className="h-5 w-5 shrink-0 accent-[var(--ink)]"
                />
              </label>
              {on && (
                <label className="mt-3 block text-sm">
                  Notify for
                  <select value={threshold ?? 80} onChange={(e) => void pickThreshold(Number(e.target.value))} className={`mt-1 bg-surface ${field}`}>
                    {THRESHOLDS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {threshold !== null && here === false && (
                <p className="mt-2 text-xs text-muted">On for your other devices. Turn it on here to get them on this one too.</p>
              )}
            </>
          )}
        </section>

        <section className="mt-3 rounded-2xl bg-sunk p-4">
          <h3 className="font-semibold">Reply tone</h3>
          <p className="mt-1 text-sm text-muted">Evok writes drafts in this tone, e.g. &ldquo;short and friendly, no exclamation marks&rdquo;.</p>
          <textarea
            value={toneText}
            onChange={(e) => {
              setToneText(e.target.value);
              setSaved(null);
            }}
            maxLength={300}
            rows={2}
            aria-label="Reply tone"
            className={`mt-3 resize-none bg-surface ${field}`}
          />
          <div className="mt-2 flex items-center justify-end gap-3">
            {saved && <span className="text-xs text-muted">{saved}</span>}
            <button onClick={() => void saveTone()} className="rounded-2xl bg-ink px-4 py-2 text-sm font-semibold text-surface hover:opacity-90">
              Save tone
            </button>
          </div>
        </section>

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-hot/12 px-3.5 py-2.5 text-sm text-ink">
            {error}
          </p>
        )}

        <section className="mt-6 flex items-center justify-between gap-3">
          <button onClick={onSignOut} className="rounded-2xl border border-line px-4 py-2 text-sm font-semibold hover:bg-sunk">
            Sign out
          </button>
          <button onClick={onDeleteAccount} className="rounded-full px-3 py-2 text-sm font-semibold text-hot hover:bg-hot/10">
            Delete account…
          </button>
        </section>
      </div>
    </div>
  );
}
