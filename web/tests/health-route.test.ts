import { beforeEach, describe, expect, it, vi } from "vitest";

const ping = vi.fn<() => Promise<void>>();
let configured = true;

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/db", () => ({ getDbPing: () => (configured ? ping : null) }));

const { GET } = await import("@/app/api/health/route");

describe("GET /api/health", () => {
  beforeEach(() => {
    configured = true;
    ping.mockReset();
  });

  it("returns 200 and status ok when the database is reachable", async () => {
    ping.mockResolvedValue();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.checks.database).toBe("ok");
  });

  it("returns 503 when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ping.mockRejectedValue(new Error("down"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).checks.database).toBe("error");
  });

  it("returns 503 when the database is not configured", async () => {
    configured = false;
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).checks.database).toBe("not_configured");
  });

  it("includes the setup checklist without exposing any value", async () => {
    ping.mockResolvedValue();
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-should-never-appear");
    vi.stubEnv("SESSION_SECRET", "a-session-secret-that-must-stay-private-123");
    try {
      const text = await (await GET()).text();
      const body = JSON.parse(text);
      expect(body.config.find((c: { id: string }) => c.id === "anthropic").status).toBe("ok");
      expect(text).not.toContain("sk-ant-should-never-appear");
      expect(text).not.toContain("a-session-secret-that-must-stay-private-123");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
