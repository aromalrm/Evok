"use client";

import { useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";
import { Highlight } from "./landing";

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
    <div className="flex flex-1 animate-rise flex-col pb-8 text-center">
      <h1 className="text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.045em] sm:text-6xl">
        Ask your <Highlight>inbox</Highlight>
      </h1>
      <p className="mx-auto mb-8 mt-4 max-w-md text-lg leading-relaxed text-zinc-600 dark:text-zinc-400">Answers come only from your mail, with a link to each email they use.</p>
      <form onSubmit={ask} className="flex gap-2 rounded-full border border-zinc-200/80 bg-white p-1.5 text-left shadow-[0_20px_50px_-24px_rgb(10_10_11/0.35)] focus-within:border-ink focus-within:ring-4 focus-within:ring-cherry/20 dark:border-zinc-800 dark:bg-zinc-950 dark:shadow-none dark:focus-within:border-zinc-500">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask your inbox, e.g. when is my flight?"
          aria-label="Ask your inbox"
          maxLength={500}
          className="min-w-0 flex-1 bg-transparent px-4 py-2 text-[15px] outline-none placeholder:text-zinc-400"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className="btn-ink px-5 py-2.5"
        >
          {busy ? "Searching…" : "Ask"}
        </button>
      </form>

      {error && <p className="mt-4 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">{error}</p>}

      {result && (
        <div className="panel mt-5 p-6 text-left" aria-live="polite">
          <p className="whitespace-pre-wrap leading-relaxed">
            {result.answer.split(/(\[S\d+\])/g).map((part, i) => {
              const s = byRef.get(part.slice(1, -1));
              if (!s) return <span key={i}>{part}</span>;
              return (
                <button
                  key={i}
                  onClick={() => onOpen(s)}
                  title={`${s.from ?? "Unknown"}: ${s.subject ?? "(no subject)"}`}
                  className="mx-0.5 rounded-full bg-cherry px-1.5 font-mono text-[11px] font-medium align-middle text-white hover:brightness-95"
                >
                  {s.ref.slice(1)}
                </button>
              );
            })}
          </p>
          {result.sources.length > 0 && (
            <ol className="mt-4 space-y-1 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
              {result.sources.map((s) => (
                <li key={s.ref}>
                  <button onClick={() => onOpen(s)} className="flex w-full gap-2 rounded-lg px-1 py-1 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800">
                    <span className="w-5 shrink-0 text-zinc-500">{s.ref.slice(1)}.</span>
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{s.from ?? "Unknown"}</span> · {s.subject ?? "(no subject)"}
                    </span>
                    <span className="shrink-0 text-zinc-500">{fmt(s.sentAt)}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {!result && !error && !busy && (
        <div className="mt-6">
          <div className="flex flex-wrap justify-center gap-2">
            {["When is my next flight?", "What did legal say about the contract?", "Any invoices due this week?"].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuestion(q)}
                className="rounded-full border border-zinc-200/80 bg-white px-3.5 py-1.5 text-sm font-medium text-zinc-600 transition hover:border-ink hover:text-ink dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-400 dark:hover:text-zinc-100"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
