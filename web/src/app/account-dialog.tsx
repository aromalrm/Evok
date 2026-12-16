"use client";

import { useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";

/** PRD: account deletion removes all data and revokes Google access. Typed confirmation. */
export function DeleteAccountDialog({ email, onClose, onDeleted }: { email: string; onClose: () => void; onDeleted: (googleRevoked: boolean) => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toLowerCase() === "delete";

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ deleted: true; googleRevoked: boolean }>("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "delete" }),
      });
      onDeleted(res.googleRevoked);
    } catch (err) {
      setBusy(false);
      setError(
        limitMessage(err) ??
          (err instanceof ApiError && err.status === 401
            ? "Your session expired. Sign in again to delete your account."
            : "Couldn't delete your account. Nothing was removed; try again."),
      );
    }
  };

  return (
    <div role="dialog" aria-modal aria-label="Delete account" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button aria-label="Close" onClick={busy ? undefined : onClose} className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" />
      <div className="relative w-full max-w-md rounded-t-[28px] bg-surface p-6 shadow-2xl sm:rounded-[28px]">
        <h2 className="text-2xl font-extrabold tracking-[-0.02em]">Delete your Evok account?</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          This erases everything Evok stored for {email || "this account"} (cards, summaries, drafts, history) and revokes
          Evok&apos;s access to your Google account. Your mail in Gmail is not touched.
        </p>
        <label className="mt-4 block text-sm">
          Type <kbd className="font-semibold">delete</kbd> to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
            autoFocus
            className="mt-1.5 w-full rounded-2xl border border-line bg-transparent px-3.5 py-2.5"
          />
        </label>
        {error && <p className="mt-3 rounded-xl bg-hot/12 px-3.5 py-2.5 text-sm text-ink">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-2xl px-4 py-2.5 text-sm font-semibold hover:bg-sunk">
            Cancel
          </button>
          <button
            onClick={() => void submit()}
            disabled={!ready || busy}
            className="rounded-2xl bg-hot px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "Deleting…" : "Delete account"}
          </button>
        </div>
      </div>
    </div>
  );
}
