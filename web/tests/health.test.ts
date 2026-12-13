import { describe, expect, it, vi } from "vitest";
import { checkHealth } from "@/lib/health";

const now = new Date("2026-12-13T00:00:00Z");

describe("checkHealth", () => {
  it("reports ok when the database answers", async () => {
    const report = await checkHealth(async () => {}, { version: "abc1234", now });
    expect(report).toEqual({
      status: "ok",
      service: "evok",
      version: "abc1234",
      time: "2026-12-13T00:00:00.000Z",
      checks: { database: "ok" },
    });
  });

  it("reports not_configured when no database is set", async () => {
    const report = await checkHealth(null, { now });
    expect(report.status).toBe("degraded");
    expect(report.checks.database).toBe("not_configured");
    expect(report.version).toBe("dev");
  });

  it("reports error without leaking details when the ping fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const report = await checkHealth(async () => {
      throw new Error("connect ECONNREFUSED db.secret-host:5432");
    });
    expect(report.checks.database).toBe("error");
    expect(JSON.stringify(report)).not.toContain("secret-host");
  });

  it("reports error when the ping times out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const report = await checkHealth(() => new Promise(() => {}), { timeoutMs: 20 });
    expect(report.checks.database).toBe("error");
  });
});
