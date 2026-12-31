import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { formatBytes, isBlockedName, MAX_TOTAL_BYTES } from "@/lib/attach-limits";
import { buildMessage, buildMessageMime, buildReply, buildReplyMime } from "@/server/drafts/mime";
import { checkFiles } from "@/server/outgoing-files";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const { POST: compose } = await import("@/app/api/compose/route");

let google: ReturnType<typeof fakeGoogle>;
beforeEach(async () => {
  db = await createTestDb();
  google = fakeGoogle([]);
  vi.stubGlobal("fetch", google.fetch);
});
afterEach(() => vi.unstubAllGlobals());

async function sendForm(userId: string, payload: unknown, files: File[]) {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  for (const f of files) form.append("file", f, f.name);
  const headers = { cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` };
  return compose(new NextRequest("http://localhost:3000/api/compose", { method: "POST", body: form, headers }));
}

describe("MIME with files (D108)", () => {
  it("keeps a message without files exactly as before", () => {
    const h = { to: "a@b.co", subject: "Hi", inReplyTo: null, references: null };
    expect(buildReply("me@x.com", h, "Hello")).toBe(buildReplyMime("me@x.com", h, "Hello").toString("base64url"));
    expect(buildMessage("me@x.com", "a@b.co", "Hi", "Hello")).not.toContain("multipart");
    expect(Buffer.from(buildMessage("me@x.com", "a@b.co", "Hi", "Hello"), "base64url").toString()).toContain("Content-Type: text/plain; charset=UTF-8");
  });

  it("builds multipart/mixed with the text first and each file base64-encoded", () => {
    const data = new Uint8Array([0, 1, 2, 250, 255]);
    const mime = buildMessageMime("me@x.com", "a@b.co", "Report", "See attached", undefined, [
      { name: "report.pdf", type: "application/pdf", data },
      { name: "café notes.txt", type: "text/plain", data: new TextEncoder().encode("hi") },
    ]).toString("utf8");
    const boundary = /boundary="([^"]+)"/.exec(mime)![1];
    const parts = mime.split(`--${boundary}`);
    expect(parts).toHaveLength(5); // headers, text, two files, closing
    expect(parts[1]).toContain("text/plain; charset=UTF-8");
    expect(parts[2]).toContain('Content-Type: application/pdf; name="report.pdf"');
    expect(parts[2]).toContain(Buffer.from(data).toString("base64"));
    // A non-ASCII name: an ASCII fallback plus the exact name in RFC 2231 form.
    expect(parts[3]).toContain('filename="caf_ notes.txt"');
    expect(parts[3]).toContain("filename*=UTF-8''caf%C3%A9%20notes.txt");
    expect(parts[4].startsWith("--")).toBe(true);
  });

  it("can't be broken by a file's name or type", () => {
    const mime = buildMessageMime("me@x.com", "a@b.co", "x", "y", undefined, [
      { name: 'evil"\r\nBcc: x@evil.com\\..\\a.txt', type: "text/html\r\nX-Bad: 1", data: new Uint8Array([1]) },
    ]).toString("utf8");
    expect(mime).not.toMatch(/\r\nBcc:/);
    expect(mime).not.toMatch(/\r\nX-Bad:/);
    expect(mime).toContain("Content-Type: application/octet-stream;");
    expect(mime).not.toMatch(/filename="[^"]*"[^;]*"/);
  });
});

describe("file checks", () => {
  it("refuses too many, too big and Gmail-blocked files", () => {
    expect(() => checkFiles(Array.from({ length: 11 }, (_, i) => ({ name: `${i}.txt`, size: 1 })))).toThrow("too_many_files");
    expect(() => checkFiles([{ name: "a.pdf", size: MAX_TOTAL_BYTES + 1 }])).toThrow("files_too_large");
    expect(() => checkFiles([{ name: "setup.EXE", size: 10 }])).toThrow("blocked_file_type");
    expect(() => checkFiles([{ name: "a.pdf", size: 10 }, { name: "b.png", size: 20 }])).not.toThrow();
    expect(isBlockedName("notes.js")).toBe(true);
    expect(isBlockedName("photo.jpeg")).toBe(false);
    expect(isBlockedName("README")).toBe(false);
    expect(formatBytes(1_234_567)).toBe("1.2 MB");
    expect(formatBytes(340_000)).toBe("340 KB");
  });
});

describe("POST /api/compose with files", () => {
  it("sends a new email with its files through the upload endpoint", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await sendForm(user.id, { to: "ada@example.com", subject: "Photos", body: "Two photos" }, [
      new File(["one"], "one.jpg", { type: "image/jpeg" }),
      new File(["two"], "two.jpg", { type: "image/jpeg" }),
    ]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true, from: "me@example.com" });
    expect(google.sent).toHaveLength(1);
    expect(google.sent[0].upload).toBe(true);
    expect(google.sent[0].threadId).toBeUndefined();
    const d = google.sent[0].decoded;
    expect(d).toContain("To: ada@example.com\r\n");
    expect(d).toContain('filename="one.jpg"');
    expect(d).toContain('filename="two.jpg"');
    expect(d).toContain(Buffer.from("two").toString("base64"));
  });

  it("refuses blocked, too many and too large files, and sends nothing", async () => {
    const { user } = await createUser(db, "me@example.com");
    const msg = { to: "ada@example.com", subject: "x", body: "y" };
    const blocked = await sendForm(user.id, msg, [new File(["MZ"], "tool.exe")]);
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toEqual({ error: "blocked_file_type" });
    const many = await sendForm(user.id, msg, Array.from({ length: 11 }, (_, i) => new File(["x"], `${i}.txt`)));
    expect(await many.json()).toEqual({ error: "too_many_files" });
    const big = await sendForm(user.id, msg, [new File([new Uint8Array(MAX_TOTAL_BYTES + 1)], "big.bin")]);
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "files_too_large" });
    expect(google.sent).toEqual([]);
  });

  it("still checks the email itself, and needs a session", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await sendForm(user.id, { to: "not an address", subject: "x" }, [new File(["a"], "a.txt")]);
    expect(await res.json()).toEqual({ error: "invalid_to" });
    const form = new FormData();
    form.append("payload", "{not json");
    const bad = await compose(new NextRequest("http://localhost:3000/api/compose", { method: "POST", body: form, headers: { cookie: `${SESSION_COOKIE}=${await createSessionToken(user.id)}` } }));
    expect(bad.status).toBe(400);
    const anon = await compose(new NextRequest("http://localhost:3000/api/compose", { method: "POST", body: new FormData() }));
    expect(anon.status).toBe(401);
    expect(google.sent).toEqual([]);
  });
});
