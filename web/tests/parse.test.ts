import { describe, expect, it } from "vitest";
import { extractBodies, parseAddress, parseThread } from "@/server/sync/parse";
import { fakeMessage } from "./helpers/gmail";

describe("Gmail parsing", () => {
  it("extracts text and html bodies and skips attachments", () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64url");
    const bodies = extractBodies({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/plain", filename: "notes.txt", body: { data: b64("attachment") } },
        {
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/plain", body: { data: b64("plain body") } },
            { mimeType: "text/html", body: { data: b64("<p>html body</p>") } },
          ],
        },
      ],
    });
    expect(bodies).toEqual({ text: "plain body", html: "<p>html body</p>" });
  });

  it("keeps every part of an email split around pictures, not just the first (D70)", () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64url");
    const bodies = extractBodies({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", body: { data: b64("<p>Before the photo</p>") } },
        { mimeType: "image/jpeg", filename: "photo.jpg", body: { attachmentId: "a1" } },
        { mimeType: "text/html", body: { data: b64("<p>After the photo</p>") } },
      ],
    });
    expect(bodies.html).toBe("<p>Before the photo</p>\n<p>After the photo</p>");
    expect(bodies.text).toBeNull();
  });

  it("decodes non-UTF-8 charsets", () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]).toString("base64url"); // "café"
    const bodies = extractBodies({
      mimeType: "text/plain",
      headers: [{ name: "Content-Type", value: 'text/plain; charset="ISO-8859-1"' }],
      body: { data: latin1 },
    });
    expect(bodies.text).toBe("café");
  });

  it("orders messages, drops drafts and derives thread state", () => {
    const t = parseThread({
      id: "t1",
      messages: [
        fakeMessage({ threadId: "t1", subject: "Re: Plan", labels: ["SENT"], at: new Date("2026-12-02T00:00:00Z") }),
        fakeMessage({ threadId: "t1", subject: "Plan", labels: ["INBOX"], at: new Date("2026-12-01T00:00:00Z") }),
        fakeMessage({ threadId: "t1", labels: ["DRAFT"], at: new Date("2026-12-03T00:00:00Z") }),
      ],
    });
    expect(t?.subject).toBe("Plan");
    expect(t?.messages).toHaveLength(2);
    expect(t?.lastMessageAt.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(t?.state).toBe("inbox");
    expect(t?.messages[1].isSentByUser).toBe(true);
  });

  it("marks threads without INBOX as done and skips draft-only threads", () => {
    expect(parseThread({ id: "t", messages: [fakeMessage({ threadId: "t", labels: ["CATEGORY_UPDATES"] })] })?.state).toBe("done");
    expect(parseThread({ id: "t", messages: [fakeMessage({ threadId: "t", labels: ["DRAFT"] })] })).toBeNull();
  });

  it("parses From headers", () => {
    expect(parseAddress('"Ada Lovelace" <Ada@Example.com>')).toEqual({ name: "Ada Lovelace", email: "ada@example.com" });
    expect(parseAddress("bob@example.com")).toEqual({ name: null, email: "bob@example.com" });
    expect(parseAddress(null)).toEqual({ name: null, email: null });
  });
});
