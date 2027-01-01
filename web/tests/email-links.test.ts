import { describe, expect, it } from "vitest";
import { linkLabel, withoutLinks } from "@/app/email-view";

describe("links in plain-text emails (D117)", () => {
  it("label a link by its site, not its long tracking address", () => {
    expect(linkLabel("https://app.heygen.com/?utm_campaign=%3CLaunch%3E&utm_source=customerio")).toBe("app.heygen.com");
    expect(linkLabel("https://www.example.com/a/b")).toBe("example.com");
    expect(linkLabel("not a url")).toBe("link");
  });

  it("drop cut-off addresses from a short preview and keep the words", () => {
    expect(withoutLinks("His avatar answers daily. HeyGen ( https://app.heygen.com/?utm=1 ) ( https://app.heygen.com/?utm_cam...")).toBe("His avatar answers daily. HeyGen");
    expect(withoutLinks("See https://x.com/a, then reply.")).toBe("See then reply.");
  });
});
