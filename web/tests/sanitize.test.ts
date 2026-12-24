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

describe("sanitizeEmailHtml keeps the email's own layout (D69)", () => {
  it("keeps style sheets and classes, so phone layouts and hidden preview lines work", () => {
    const out = sanitizeEmailHtml(
      `<html><head><style>.pre{display:none}@media (max-width:600px){.col{width:100%!important}}</style></head><body><div class="pre" id="top">Preview</div><td background="https://x/y.png">a</td></body></html>`,
    );
    expect(out).toContain("<style>.pre{display:none}@media (max-width:600px){.col{width:100%!important}}</style>");
    expect(out).toContain('class="pre"');
    expect(out).toContain('id="top"');
  });

  it("turns off the email's own dark-mode rules, so no white text on Evok's white page", () => {
    const out = sanitizeEmailHtml(`<style>.t{color:#111}@media (prefers-color-scheme: dark){.t{color:#fff!important}} @media screen and (PREFERS-COLOR-SCHEME:DARK){.u{color:#eee}}</style><p class="t">Hi &amp; bye</p>`);
    expect(out).not.toMatch(/prefers-color-scheme\s*:\s*dark/i);
    expect(out).toContain("<style>.t{color:#111}@media (prefers-color-scheme: evok-light){.t{color:#fff!important}}");
    expect(out).toContain("Hi &amp; bye");
  });

  it("keeps CSS child selectors, but a style sheet still can't close itself early", () => {
    const out = sanitizeEmailHtml(`<style>.a > .b{color:red} x{content:"</style><img src=x onerror=alert(1)>"}</style><p>ok</p>`);
    expect(out).toContain(".a > .b{color:red}");
    // The block ends at the first </style>, as a browser reads it; what follows is cleaned as HTML.
    expect(out).not.toMatch(/onerror/i);
    expect(out.match(/<\/style>/g)).toHaveLength(1);
  });

  it("a style sheet can't smuggle in a script or an event handler", () => {
    const out = sanitizeEmailHtml(`<style>p{color:red}</style ><script>alert(1)</script><style>x{}</style><img src=x onerror="steal()"><svg><style><img src=x onerror=alert(1)></style></svg>`);
    expect(out).not.toMatch(/<script|onerror|<svg/i);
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
