"use client";

import { useState, useSyncExternalStore } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";
import { usePreview } from "@/lib/preview-flag";
import { Highlight } from "./landing";

/** D102: the last few questions asked, kept on this device only (cleared at sign-out). */
const RECENT_KEY = "evok:recent-questions";
const RECENT_MAX = 5;
const recentListeners = new Set<() => void>();
function readRecent(): string {
  try {
    return localStorage.getItem(RECENT_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}
function parseRecent(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((q): q is string => typeof q === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
export function addRecent(list: string[], q: string): string[] {
  const t = q.trim();
  return [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX);
}
function saveRecent(list: string[]) {
  try {
    if (list.length) localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECENT_KEY);
  } catch {
    // Private mode: nothing is kept.
  }
  recentListeners.forEach((fn) => fn());
}
function useRecent(): string[] {
  const raw = useSyncExternalStore(
    (fn) => {
      recentListeners.add(fn);
      return () => {
        recentListeners.delete(fn);
      };
    },
    readRecent,
    () => "[]",
  );
  return parseRecent(raw);
}

export type SearchSourceItem = { ref: string; threadId: string; messageId: string; subject: string | null; from: string | null; sentAt: string };
type Result = { found: boolean; answer: string; sources: SearchSourceItem[] };

const ERRORS: Record<string, string> = {
  search_not_configured: "Search is not set up on the server yet (OPENAI_API_KEY).",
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
  // D102 (preview, ?nav=next): a calmer look and recent questions.
  const next = usePreview("nav");
  const recent = useRecent();

  const ask = async (e: React.FormEvent | null, asked = question) => {
    e?.preventDefault();
    if (!asked.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api<Result>("/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: asked }) }));
      if (next) saveRecent(addRecent(recent, asked));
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
    <>
    {/* Outside the rising wrapper: a transform there would trap this fixed layer in its box. */}
    {!next && <SearchSky />}
    <div className="relative flex flex-1 animate-rise flex-col pb-8 pt-6 text-center sm:pt-14">
      {/* D81: a quieter, sharper type scale over a slow red aurora. */}
      <p className="relative mx-auto inline-flex items-center gap-2 rounded-full border border-zinc-200/80 bg-white/70 px-3 py-1 text-[12px] font-semibold text-zinc-600 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-300">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-cherry shadow-[0_0_10px_2px_rgb(255_51_88/0.7)]" />
        Answers from your mail only
      </p>
      <h1 className="relative mt-5 text-[2.5rem] font-bold leading-[1.05] tracking-[-0.035em] sm:text-[3.6rem]">
        Ask your{" "}
        {next ? <Highlight>inbox</Highlight> : <span className="text-cherry [text-shadow:0_0_28px_rgb(210_4_45/0.35)] dark:[text-shadow:0_0_32px_rgb(210_4_45/0.7)]">inbox</span>}
      </h1>
      <p className="relative mx-auto mb-8 mt-3 max-w-sm text-balance text-[15px] leading-relaxed text-zinc-500 sm:text-base dark:text-zinc-400">Ask anything. Every answer links to the emails it came from.</p>
      <form
        onSubmit={ask}
        className="relative flex items-center gap-2 rounded-full border border-zinc-200/80 bg-white/80 p-1.5 pl-4 text-left shadow-[0_20px_50px_-24px_rgb(10_10_11/0.35)] backdrop-blur-xl focus-within:border-cherry/60 focus-within:ring-4 focus-within:ring-cherry/20 dark:border-white/10 dark:bg-white/[0.06] dark:shadow-[0_20px_60px_-20px_rgb(255_51_88/0.35)]"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-zinc-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. When is my flight?"
          aria-label="Ask your inbox"
          maxLength={500}
          className="min-w-0 flex-1 bg-transparent px-1 py-2.5 text-[15px] outline-none placeholder:text-zinc-400"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className={`btn-cherry px-5 py-2.5 ${next ? "disabled:bg-zinc-200 disabled:text-zinc-500 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400" : "disabled:opacity-50"}`}
        >
          {busy ? "Searching…" : "Ask"}
        </button>
      </form>

      {error && <p className="relative mt-4 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">{error}</p>}

      {result && (
        <div className="relative mt-5 rounded-[1.6rem] border border-zinc-200/80 bg-white/85 p-6 text-left shadow-[0_30px_60px_-30px_rgb(10_10_11/0.3)] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/70" aria-live="polite">
          <p className="whitespace-pre-wrap text-[15px] leading-7">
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
        <div className="relative mt-6">
          {next && recent.length > 0 && (
            <div className="mb-5">
              <p className="mb-2 flex items-center justify-center gap-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
                Recent
                <button type="button" onClick={() => saveRecent([])} className="rounded-full px-1.5 normal-case tracking-normal text-zinc-400 underline-offset-2 hover:text-ink hover:underline dark:hover:text-white">
                  Clear
                </button>
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {recent.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setQuestion(q);
                      void ask(null, q);
                    }}
                    className="flex max-w-full items-center gap-1.5 rounded-full bg-zinc-900/[0.05] px-3.5 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-900/10 dark:bg-white/[0.08] dark:text-zinc-200 dark:hover:bg-white/[0.14]"
                  >
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-zinc-400" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />
                    </svg>
                    <span className="truncate">{q}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            {["When is my next flight?", "What did legal say about the contract?", "Any invoices due this week?"].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuestion(q)}
                className="rounded-full border border-zinc-200/80 bg-white/70 px-3.5 py-1.5 text-[13px] font-medium text-zinc-600 backdrop-blur-md transition hover:border-cherry/50 hover:text-ink dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-300 dark:hover:border-cherry/50 dark:hover:text-white"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
    </>
  );
}

/**
 * D81: the Search background, a slow aurora in Evok red with a faint dot grid. It fills the
 * screen next to the sidebar, sits behind everything, and stays still with reduced motion.
 */
function SearchSky() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden sm:left-[5.5rem] lg:left-64">
      <div className="aurora absolute -left-[20%] -top-[25%] h-[70vh] w-[80vw] rounded-full bg-[#e3173f] opacity-30 blur-[100px] dark:opacity-40" />
      <div className="aurora aurora-2 absolute -right-[25%] top-[10%] h-[60vh] w-[70vw] rounded-full bg-[#7c1d6f] opacity-25 blur-[110px] dark:opacity-45" />
      <div className="aurora aurora-3 absolute -bottom-[30%] left-[15%] h-[55vh] w-[70vw] rounded-full bg-[#ff7a59] opacity-20 blur-[120px] dark:opacity-25" />
      <div className="absolute inset-0 bg-[radial-gradient(rgb(120_120_130/0.25)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(70%_60%_at_50%_35%,black,transparent)] dark:bg-[radial-gradient(rgb(255_255_255/0.09)_1px,transparent_1px)]" />
    </div>
  );
}
