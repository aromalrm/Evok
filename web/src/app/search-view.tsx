"use client";

import { useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";

export type SearchSourceItem = { ref: string; threadId: string; messageId: string; subject: string | null; from: string | null; sentAt: string };
type Result = { found: boolean; answer: string; sources: SearchSourceItem[] };

const ERRORS: Record<string, string> = {
  search_not_configured: "Search is not set up on the server yet (ANTHROPIC_API_KEY).",
  search_declined: "Couldn't answer that one. Try asking it another way.",
  question_too_long: "That question is too long. Keep it under 500 characters.",
};

function message(err: unknown): string {
  const limited = limitMessage(err);
  if (limited) return limited;
  if (err instanceof ApiError) return ERRORS[err.code] ?? `Something went wrong (${err.code}).`;
  if (!navigator.onLine) return "You're offline. Search needs a connection.";
  return "Something went wrong. Try again.";
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });

/** "Priya Shah <priya@acme.io>" → "Priya Shah"; a bare address stays as it is. */
export function displayName(from: string | null): string {
  if (!from) return "Unknown sender";
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (!m) return from.trim();
  return m[1].trim() || m[2].trim();
}

/** PRD F6: ask your inbox. Every claim in the answer links to the email it came from. */
export function SearchView({ onOpen, onAuthError }: { onOpen: (s: SearchSourceItem) => void; onAuthError: (e: unknown) => void }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api<Result>("/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      setResult(null);
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const byRef = new Map(result?.sources.map((s) => [s.ref, s]) ?? []);

  return (
    <div className="flex flex-1 flex-col px-5 pb-8">
      <form onSubmit={ask} className="flex gap-2 rounded-[22px] border border-line bg-surface p-1.5 focus-within:border-link focus-within:ring-2 focus-within:ring-link/25">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask your inbox, e.g. when is my flight?"
          aria-label="Ask your inbox"
          maxLength={500}
          className="min-w-0 flex-1 bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-muted/70"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className="rounded-2xl bg-ink px-5 py-2 text-sm font-semibold text-surface hover:opacity-90 disabled:opacity-40"
        >
          {busy ? "Searching…" : "Ask"}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-hot/12 px-3.5 py-2.5 text-sm text-ink">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-5" aria-live="polite">
          <p className="whitespace-pre-wrap px-1 text-xl font-medium leading-relaxed tracking-[-0.01em]">
            {result.answer.split(/(\[S\d+\])/g).map((part, i) => {
              const s = byRef.get(part.slice(1, -1));
              if (!s) return <span key={i}>{part}</span>;
              return (
                <button
                  key={i}
                  onClick={() => onOpen(s)}
                  aria-label={`Source ${s.ref.slice(1)}: ${displayName(s.from)}, ${s.subject ?? "no subject"}`}
                  title={`${displayName(s.from)}: ${s.subject ?? "(no subject)"}`}
                  className="mx-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-link/12 px-1.5 align-[0.15em] text-xs font-bold text-link hover:bg-link/20"
                >
                  {s.ref.slice(1)}
                </button>
              );
            })}
          </p>
          {result.sources.length > 0 && (
            <>
              <h3 className="mt-6 px-1 text-sm font-semibold text-muted">Sources</h3>
              <ol className="mt-2 divide-y divide-line overflow-hidden rounded-[22px] border border-line bg-surface">
                {result.sources.map((s) => (
                  <li key={s.ref}>
                    <button onClick={() => onOpen(s)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunk">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-link/12 text-xs font-bold text-link">{s.ref.slice(1)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{s.subject ?? "(no subject)"}</span>
                        <span className="block truncate text-sm text-muted">{displayName(s.from)}</span>
                      </span>
                      <span className="shrink-0 text-sm text-muted">{fmt(s.sentAt)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
      {!result && !error && !busy && (
        <div className="mt-10 px-6 text-center">
          <p className="text-lg font-semibold">Ask anything about your mail</p>
          <p className="mt-1 text-sm text-muted">Answers come only from your emails, and each one links to the messages it used.</p>
        </div>
      )}
    </div>
  );
}
