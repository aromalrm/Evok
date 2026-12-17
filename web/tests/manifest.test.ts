import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

describe("web app manifest (D41)", () => {
  const m = manifest();

  it("opens full screen from the home screen at the inbox", () => {
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.name).toBe("Evok");
  });

  it("has installable icons, including a maskable one", () => {
    const sizes = (m.icons ?? []).map((i) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect((m.icons ?? []).some((i) => i.purpose === "maskable")).toBe(true);
  });
});
