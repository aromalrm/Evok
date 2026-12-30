import { describe, expect, it } from "vitest";
import { snippetOf } from "@/app/email-view";

describe("folded message preview (D100)", () => {
  it("uses the plain text, squashed to one line", () => {
    expect(snippetOf({ text: "Hi Alex,\n\n  see you  soon", html: null })).toBe(
      "Hi Alex, see you soon",
    );
  });

  it("drops an HTML email's tags, styles and scripts", () => {
    const html =
      "<html><head><title>x</title></head><style>p{color:red}</style><script>alert(1)</script><p>Hello&nbsp;<b>there</b> &amp; welcome</p>";
    expect(snippetOf({ text: null, html })).toBe("Hello there & welcome");
  });

  it("keeps it short", () => {
    expect(snippetOf({ text: "a".repeat(500), html: null })).toHaveLength(140);
  });
});
