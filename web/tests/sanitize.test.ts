import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml, toPreview } from "@/server/sanitize";

describe("sanitizeEmailHtml", () => {
  it("removes scripts, event handlers, forms and frames", () => {
    const out = sanitizeEmailHtml(
      `<p onclick="steal()">Hi</p><script>alert(1)</script><iframe src="https://evil"></iframe><form action="x"><input name="pw"></form><img src="https://t.co/p.gif" onerror="x()">`,
    );
    expect(out).not.toMatch(/script|onclick|onerror|iframe|<form|<input/i);
    expect(out).toContain("<p>Hi</p>");
  });

  it("blocks javascript: links and opens links in a new tab", () => {
    const out = sanitizeEmailHtml(`<a href="javascript:alert(1)">x</a><a href="https://example.com">y</a>`);
    expect(out).not.toContain("javascript:");
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain("noopener");
  });

  it("keeps layout: tables and inline styles", () => {
    const out = sanitizeEmailHtml(`<table cellpadding="4"><tr><td style="color:red">x</td></tr></table>`);
    expect(out).toContain("<table");
    expect(out).toContain('style="color:red"');
  });
});

describe("toPreview", () => {
  it("drops quoted replies and collapses whitespace", () => {
    expect(toPreview("Sounds good.\n\n> On Monday you wrote:\n> old text", null)).toBe("Sounds good.");
  });
  it("falls back to HTML text", () => {
    expect(toPreview(null, "<p>Hello&nbsp;<b>there</b></p><script>x</script>")).toBe("Hello there");
  });
  it("truncates long text", () => {
    const p = toPreview("word ".repeat(200), null, 50);
    expect(p.length).toBeLessThanOrEqual(50);
    expect(p.endsWith("…")).toBe(true);
  });
});
