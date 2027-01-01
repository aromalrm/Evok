"use client";

import { useEffect, useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";
import { Alien } from "./alien";

/** Same limits as the server (D113). */
const MAX_LINES = 8;
const LINE_CHARS = 160;

type Taste = { enabled: boolean; lines: string[]; learnedAt: string | null };

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function errorText(err: unknown): string {
  if (err instanceof ApiError && err.code === "not_enough_sent_mail")
    return "Evok needs at least 3 emails you've sent. Reply to a few emails, then try again.";
  if (err instanceof ApiError && err.code === "taste_not_configured") return "Taste isn't set up on the server yet.";
  if (err instanceof ApiError && err.code === "taste_declined") return "Evok couldn't find a clear style yet. Try again after a few more replies.";
  return limitMessage(err) ?? "Couldn't do that. Try again.";
}

/**
 * D113 Taste: Evok reads your sent replies and writes a few lines on how you write, so drafts
 * sound like you. You can edit the lines, switch Taste off, learn again or forget it.
 */
export function TasteCard() {
  const [taste, setTaste] = useState<Taste | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"learn" | "save" | "reset" | "switch" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);

  const show = (t: Taste) => {
    setTaste(t);
    setText(t.lines.join("\n"));
  };

  useEffect(() => {
    api<Taste>("/api/taste").then(show, (err) => setNote(errorText(err)));
  }, []);

  const run = async (kind: NonNullable<typeof busy>, call: () => Promise<Taste>, done?: string) => {
    setBusy(kind);
    setNote(null);
    try {
      show(await call());
      if (done) setNote(done);
      // D114: the alien celebrates a fresh learn.
      setFresh(kind === "learn");
    } catch (err) {
      setNote(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const learn = async () => {
    setFresh(false);
    await run("learn", () => api<Taste>("/api/taste/learn", { method: "POST" }), "Learned from your sent mail.");
  };
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const save = () =>
    run(
      "save",
      () => api<Taste>("/api/taste", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines }) }),
      "Saved.",
    );
  const reset = () => {
    if (!window.confirm("Forget your taste? Drafts go back to using only your recent emails and tone note.")) return;
    void run("reset", () => api<Taste>("/api/taste", { method: "DELETE" }), "Forgotten.");
  };
  const flip = (on: boolean) =>
    run("switch", () => api<Taste>("/api/taste", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: on }) }));

  if (!taste)
    return note ? (
      <p className="text-sm text-zinc-500">{note}</p>
    ) : (
      <div aria-label="Loading Taste" className="space-y-3">
        <div className="skeleton h-4 w-2/3 rounded-full" />
        <div className="skeleton h-3 w-full rounded-full" />
        <div className="skeleton h-3 w-4/5 rounded-full" />
      </div>
    );

  const learned = taste.lines.length > 0;
  const dirty = lines.join("\n") !== taste.lines.join("\n");
  const tooMany = lines.length > MAX_LINES || lines.some((l) => l.length > LINE_CHARS);

  return (
    <div>
      <label className="flex items-center justify-between gap-4 text-sm">
        <span className="font-medium">Write drafts in my style</span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Write drafts in my style"
          checked={taste.enabled}
          disabled={busy !== null}
          onChange={(e) => void flip(e.target.checked)}
          className="switch"
        />
      </label>

      {!learned ? (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-900">
          <Alien mood={busy === "learn" ? "thinking" : "idle"} className="h-10 w-10 shrink-0 text-cherry" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {busy === "learn" ? "Reading your sent mail…" : "Evok reads up to 50 emails you've sent and notes how you write: greetings, sign-offs, length, tone and the phrases you use."}
          </p>
        </div>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote(null);
            }}
            // Room for each habit to wrap onto a second line on a phone.
            rows={Math.min(14, Math.max(3, Math.ceil(lines.length * 1.4) + 1))}
            aria-label="Your taste, one habit per line"
            disabled={!taste.enabled}
            className="mt-4 w-full resize-none rounded-2xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm leading-relaxed outline-none focus:border-ink focus:bg-white focus:ring-4 focus:ring-cherry/25 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:focus:border-zinc-400"
          />
          <p className="mt-1 px-1 text-xs text-zinc-500">
            One habit per line{taste.learnedAt ? ` · learned ${shortDate(taste.learnedAt)}` : ""}. Edit anything that isn&rsquo;t you.
            {tooMany && ` Keep it to ${MAX_LINES} lines of up to ${LINE_CHARS} characters.`}
          </p>
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {note && (
          <span role="status" className="mr-auto flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            {fresh && <Alien pose="full" mood="celebrating" className="h-10 w-10 shrink-0 text-cherry" />}
            {note}
          </span>
        )}
        {learned && (
          <button onClick={reset} disabled={busy !== null} className="rounded-full px-3 py-2 text-sm font-medium text-zinc-500 hover:text-red-600 disabled:opacity-50 dark:hover:text-red-400">
            Forget
          </button>
        )}
        <button
          onClick={() => void learn()}
          disabled={busy !== null || !taste.enabled}
          className={`${learned ? "rounded-full border border-zinc-200 px-4 py-2 text-sm font-semibold hover:border-ink dark:border-zinc-800 dark:hover:border-zinc-400" : "btn-ink px-4 py-2 text-sm"} disabled:opacity-50`}
        >
          {busy === "learn" ? "Learning…" : learned ? "Learn again" : "Learn my taste"}
        </button>
        {learned && (
          <button onClick={() => void save()} disabled={busy !== null || !dirty || tooMany || !taste.enabled} className="btn-ink px-4 py-2 text-sm disabled:bg-zinc-200 disabled:text-zinc-500 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500">
            Save
          </button>
        )}
      </div>
    </div>
  );
}
