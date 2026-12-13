"use client";

import { useCallback, useEffect, useState } from "react";
import type { HealthReport } from "@/lib/health";

type State =
  | { kind: "loading" }
  | { kind: "loaded"; report: HealthReport }
  | { kind: "unreachable" };

const LABELS: Record<string, string> = {
  ok: "OK",
  error: "Error",
  not_configured: "Not configured",
};

export function HealthStatus() {
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      setState({ kind: "loaded", report: (await res.json()) as HealthReport });
    } catch {
      setState({ kind: "unreachable" });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    void load();
  }, [load]);

  const ok = state.kind === "loaded" && state.report.status === "ok";
  const headline =
    state.kind === "loading"
      ? "Checking server…"
      : state.kind === "unreachable"
        ? "Server unreachable"
        : ok
          ? "Server OK"
          : "Server degraded";

  return (
    <section
      aria-live="polite"
      className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex items-center gap-3">
        <span
          className={`h-3 w-3 rounded-full ${
            state.kind === "loading" ? "bg-zinc-400 animate-pulse" : ok ? "bg-emerald-500" : "bg-red-500"
          }`}
        />
        <h2 className="text-lg font-semibold" data-testid="health-headline">
          {headline}
        </h2>
      </div>
      {state.kind === "loaded" && (
        <dl className="mt-4 grid grid-cols-2 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <dt>Database</dt>
          <dd className="text-right">{LABELS[state.report.checks.database]}</dd>
          <dt>Version</dt>
          <dd className="text-right font-mono">{state.report.version}</dd>
        </dl>
      )}
      <button
        onClick={() => void load()}
        className="mt-5 w-full rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
      >
        Check again
      </button>
    </section>
  );
}
