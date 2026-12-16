export type CheckResult = "ok" | "error" | "not_configured";

import type { ConfigItem } from "./config-check";

export type HealthReport = {
  status: "ok" | "degraded";
  service: "evok";
  version: string;
  time: string;
  checks: { database: CheckResult };
  /** Setup checklist (presence and format only), when the caller provides it. */
  config?: ConfigItem[];
};

const DB_TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Builds the health report. `pingDb` is null when no database is configured.
 * Never includes error details in the response: they can leak hostnames.
 */
export async function checkHealth(
  pingDb: (() => Promise<void>) | null,
  opts: { version?: string; now?: Date; timeoutMs?: number; config?: ConfigItem[] } = {},
): Promise<HealthReport> {
  let database: CheckResult = "not_configured";
  if (pingDb) {
    try {
      await withTimeout(pingDb(), opts.timeoutMs ?? DB_TIMEOUT_MS);
      database = "ok";
    } catch (err) {
      console.error("health: database check failed", (err as Error)?.name);
      database = "error";
    }
  }
  return {
    status: database === "ok" ? "ok" : "degraded",
    service: "evok",
    version: opts.version ?? "dev",
    time: (opts.now ?? new Date()).toISOString(),
    checks: { database },
    ...(opts.config ? { config: opts.config } : {}),
  };
}
