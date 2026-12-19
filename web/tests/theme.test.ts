import { describe, expect, it } from "vitest";
import { parseChoice, resolveTheme, THEME_KEY, THEME_SCRIPT } from "@/lib/theme";

/** Runs the <head> script against a fake page, as the browser would before first paint. */
function runScript(stored: string | null, systemDark: boolean, storageThrows = false) {
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  const localStorage = {
    getItem: (k: string) => {
      if (storageThrows) throw new Error("blocked");
      return k === THEME_KEY ? stored : null;
    },
  };
  const matchMedia = () => ({ matches: systemDark });
  new Function("localStorage", "matchMedia", "document", THEME_SCRIPT)(localStorage, matchMedia, { documentElement: root });
  return root;
}

describe("theme choice", () => {
  it("parses stored values, defaulting to system", () => {
    expect(parseChoice("dark")).toBe("dark");
    expect(parseChoice("light")).toBe("light");
    expect(parseChoice("purple")).toBe("system");
    expect(parseChoice(null)).toBe("system");
  });

  it("resolves system from the device setting, and explicit choices as given", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("head script", () => {
  it.each([
    [null, false, "light"],
    [null, true, "dark"],
    ["light", true, "light"],
    ["dark", false, "dark"],
    ["junk", true, "dark"],
  ])("stored %s, device dark %s → %s", (stored, systemDark, want) => {
    const root = runScript(stored, systemDark);
    expect(root.dataset.theme).toBe(want);
    expect(root.style.colorScheme).toBe(want);
  });

  it("never throws when storage is blocked; the CSS fallback then applies", () => {
    const root = runScript(null, true, true);
    expect(root.dataset.theme).toBeUndefined();
  });
});
