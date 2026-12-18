"use client";

import { useCallback, useEffect, useState } from "react";
import { configReady, type ConfigItem } from "@/lib/config-check";
import type { HealthReport } from "@/lib/health";

type State =
  | { kind: "loading" }
  | { kind: "loaded"; report: HealthReport }
  | { kind: "unreachable" };

const DB_LABELS: Record<string, string> = {
  ok: "Connected",
  error: "Can't connect",
  not_configured: "Not configured",
};

const STEPS: Record<number, string> = {
  1: "Supabase",
  2: "Google Cloud",
  3: "App URL and secrets",
  4: "AI and feature keys",
  5: "Public launch",
};

const MARK: Record<ConfigItem["status"], { text: string; className: string }> = {
  ok: { text: "✓", className: "bg-ink text-white dark:bg-white dark:text-ink" },
  missing: { text: "!", className: "bg-cherry text-white" },
  invalid: { text: "!", className: "bg-cherry text-white" },
  off: { text: "–", className: "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" },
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
  const config = state.kind === "loaded" ? (state.report.config ?? []) : [];
  const ready = ok && configReady(config);
  const headline =
    state.kind === "loading"
      ? "Checking server…"
      : state.kind === "unreachable"
        ? "Server unreachable"
        : ok
          ? "Server OK"
          : "Server degraded";

  return (
    <section aria-live="polite" className="w-full max-w-xl space-y-6">
      <div className="surface p-6">
        <div className="flex items-center gap-3">
          <span
            className={`h-3 w-3 rounded-full ${state.kind === "loading" ? "animate-pulse bg-zinc-400" : ok ? "bg-ink dark:bg-white" : "bg-cherry"}`}
          />
          <h2 className="font-display text-2xl" data-testid="health-headline">
            {headline}
          </h2>
        </div>
        {state.kind === "loaded" && (
          <>
            <dl className="mt-4 grid grid-cols-2 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
              <dt>Database</dt>
              <dd className="text-right font-semibold">{DB_LABELS[state.report.checks.database]}</dd>
              <dt>Version</dt>
              <dd className="text-right font-mono">{state.report.version}</dd>
              <dt>Ready for sign-in</dt>
              <dd className={`text-right font-bold ${ready ? "" : "text-cherry"}`}>{ready ? "Yes" : "Not yet"}</dd>
            </dl>
          </>
        )}
      </div>

      {config.length > 0 && (
        <div className="space-y-5">
          {[1, 2, 3, 4].map((step) => {
            const rows = config.filter((c) => c.step === step);
            if (!rows.length) return null;
            return (
              <div key={step}>
                <p className="eyebrow mb-2">
                  Step {step} · {STEPS[step]}
                </p>
                <ul className="surface divide-y divide-zinc-200/80 overflow-hidden dark:divide-zinc-800">
                  {rows.map((c) => (
                    <li key={c.id} className="flex items-start gap-3 px-5 py-3.5">
                      <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold ${MARK[c.status].className}`}>
                        {MARK[c.status].text}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">
                          {c.label}
                          {c.required && <span className="ml-1.5 text-xs font-bold text-zinc-400">Required</span>}
                        </span>
                        {c.hint && <span className={`mt-0.5 block text-sm ${c.status === "off" ? "text-zinc-500" : "text-cherry-deep dark:text-cherry"}`}>{c.hint}</span>}
                      </span>
                      <span className="sr-only">{c.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      <button onClick={() => void load()} className="btn-ink w-full">
        Check again
      </button>
    </section>
  );
}
