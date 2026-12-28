"use client";

import { useEscape } from "./use-escape";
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

  useEscape(() => !busy && onClose());
  return (
    <div role="dialog" aria-modal aria-label="Delete account" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button aria-label="Close" onClick={busy ? undefined : onClose} className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" />
      <div className="relative w-full pb-safe-6 max-w-md animate-rise rounded-t-[2rem] bg-paper p-6 shadow-float sm:pb-6 sm:rounded-[2rem] dark:bg-zinc-900">
        <h2 className="font-semibold text-3xl leading-tight tracking-[-0.04em]">Delete your Evok account?</h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          This erases everything Evok stored for {email || "this account"} (cards, summaries, drafts, history) and revokes
          Evok&apos;s access to your Google account. Your mail in Gmail is not touched.
        </p>
        <label className="mt-4 block text-sm">
          Type <span className="font-mono font-semibold">delete</span> to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
            autoFocus
            className="mt-1 w-full rounded-2xl border border-zinc-300 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
        {error && <p className="mt-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-full px-4 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            onClick={() => void submit()}
            disabled={!ready || busy}
            className="btn bg-cherry text-white hover:brightness-95"
          >
            {busy ? "Deleting…" : "Delete account"}
          </button>
        </div>
      </div>
    </div>
  );
}
