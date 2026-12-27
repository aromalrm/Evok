import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { disposition, servedType } from "@/server/attachments";
import { fetchEmailImage, proxiedImageUrl, validImageSignature } from "@/server/images";
import type { GuardDeps } from "@/server/guarded-fetch";
import type { ThreadMessage } from "@/server/threads";
import { sanitizeEmailHtml } from "@/server/sanitize";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const fake = vi.hoisted(() => ({ image: null as { body: Uint8Array; type: string } | null, message: null as unknown, attachment: { data: "" } }));
vi.mock("@/server/images", async (orig) => {
  const real = await orig<typeof import("@/server/images")>();
  return { ...real, fetchEmailImage: (u: string, deps?: GuardDeps) => (deps ? real.fetchEmailImage(u, deps) : Promise.resolve(fake.image)) };
});
vi.mock("@/server/accounts", async (orig) => ({
  ...(await orig<typeof import("@/server/accounts")>()),
  gmailForAccount: () => ({ getFullMessage: async () => fake.message, getAttachment: async () => fake.attachment }),
}));
const img = await import("@/app/api/img/route");
const att = await import("@/app/api/attachment/route");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
const cookie = async (userId: string) => ({ headers: { cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` } });

beforeEach(async () => {
  db = await createTestDb();
  fake.image = null;
});

describe("pictures in emails go through Evok (D70)", () => {
  it("signs each picture for one user", () => {
    const url = proxiedImageUrl("user-a", "https://cdn.example.com/a.png?x=1")!;
    const sig = new URL(url, "http://x").searchParams.get("s")!;
    expect(url).toMatch(/^\/api\/img\?u=https%3A%2F%2Fcdn\.example\.com%2Fa\.png%3Fx%3D1&s=/);
    expect(validImageSignature("user-a", "https://cdn.example.com/a.png?x=1", sig)).toBe(true);
    expect(validImageSignature("user-b", "https://cdn.example.com/a.png?x=1", sig)).toBe(false);
    expect(validImageSignature("user-a", "https://cdn.example.com/other.png", sig)).toBe(false);
    expect(proxiedImageUrl("u", "javascript:alert(1)")).toBeNull();
    expect(proxiedImageUrl("u", "https://x.example/" + "a".repeat(3000))).toBeNull();
  });

  it("rewrites every picture address: <img>, background, inline styles, style sheets, cid:", () => {
    const links = { image: (u: string) => `/api/img?u=${encodeURIComponent(u)}`, cid: (c: string) => (c === "logo@x" ? "/api/attachment?part=1" : null) };
    const out = sanitizeEmailHtml(
      `<style>.h{background:url('https://e.example/bg.png')}</style><td background="http://e.example/t.gif" style="background-image:url(https://e.example/s.png)">x</td><img src="https://e.example/a.png"><img src="cid:logo@x"><img src="cid:missing">`,
      links,
    );
    expect(out).not.toMatch(/="https?:|url\(['"]?https?:/);
    expect(out).toContain(`url("/api/img?u=https%3A%2F%2Fe.example%2Fbg.png")`);
    expect(out).toContain(`background="/api/img?u=http%3A%2F%2Fe.example%2Ft.gif"`);
    expect(out).toContain(`src="/api/img?u=https%3A%2F%2Fe.example%2Fa.png"`);
    expect(out).toContain(`src="/api/attachment?part=1"`);
    expect(out).toContain(`src="cid:missing"`); // unknown: left as is, and the viewer can't load it
  });

  it("fetches only public pictures, http or https, images only, size capped", async () => {
    const routes: Record<string, () => Response> = {
      "http://e.example/a.gif": () => new Response(PNG as BodyInit, { headers: { "content-type": "image/gif" } }),
      "https://e.example/page": () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      "https://e.example/huge.png": () => new Response(new Uint8Array(4_100_000) as BodyInit, { headers: { "content-type": "image/png" } }),
      "https://e.example/hop": () => new Response(null, { status: 302, headers: { location: "http://10.0.0.5/x.png" } }),
    };
    const fetched: string[] = [];
    const deps: GuardDeps = {
      fetch: (async (u: string) => (fetched.push(String(u)), routes[String(u)]?.() ?? new Response("", { status: 404 }))) as typeof fetch,
      isPublic: async (u: URL) => !u.hostname.startsWith("10."),
    };
    expect((await fetchEmailImage("http://e.example/a.gif", deps))?.type).toBe("image/gif");
    expect(await fetchEmailImage("https://e.example/page", deps)).toBeNull();
    expect(await fetchEmailImage("https://e.example/huge.png", deps)).toBeNull();
    expect(await fetchEmailImage("https://e.example/hop", deps)).toBeNull();
    expect(await fetchEmailImage("http://e.example:8080/a.gif", deps)).toBeNull();
    expect(await fetchEmailImage("https://localhost/a.png", deps)).toBeNull();
    expect(fetched).not.toContain("http://10.0.0.5/x.png");
  });

  it("GET /api/img: only addresses signed for this user; locked-down headers", async () => {
    const { user } = await createUser(db, "me@example.com");
    const { user: other } = await createUser(db, "other@example.com");
    const path = proxiedImageUrl(user.id, "https://e.example/a.png")!;
    fake.image = { body: PNG, type: "image/png" };
    const ok = await img.GET(new NextRequest(`http://localhost:3000${path}`, await cookie(user.id)));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await img.GET(new NextRequest(`http://localhost:3000${path}`, await cookie(other.id)))).status).toBe(400);
    expect((await img.GET(new NextRequest(`http://localhost:3000/api/img?u=https%3A%2F%2Fevil.example%2Fx&s=nope`, await cookie(user.id)))).status).toBe(400);
    expect((await img.GET(new NextRequest(`http://localhost:3000${path}`))).status).toBe(401);
    fake.image = null;
    expect((await img.GET(new NextRequest(`http://localhost:3000${path}`, await cookie(user.id)))).status).toBe(404);
  });
});

describe("GET /api/attachment (D70)", () => {
  const message = (parts: unknown[]) => ({ id: "18c0ffee00000001", threadId: "t", payload: { mimeType: "multipart/mixed", parts } });

  it("pictures open in place; any other file is downloaded; only the user's own accounts", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const { user: other } = await createUser(db, "other@example.com");
    fake.message = message([
      { partId: "1", mimeType: "image/png", filename: "photo.png", body: { attachmentId: "a1", size: 6 } },
      { partId: "2", mimeType: "text/html", filename: 'evil".html', body: { data: Buffer.from("<script>alert(1)</script>").toString("base64url"), size: 25 } },
    ]);
    fake.attachment = { data: Buffer.from(PNG).toString("base64url") };
    const get = async (q: string, uid: string | null = user.id) =>
      att.GET(new NextRequest(`http://localhost:3000/api/attachment${q}`, uid ? await cookie(uid) : {}));
    const q = (part: string, acc = account.id) => `?account=${acc}&message=18c0ffee00000001&part=${part}`;

    const pic = await get(q("1"));
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/png");
    expect(pic.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(PNG);

    const html = await get(q("2"));
    expect(html.headers.get("content-type")).toBe("application/octet-stream");
    expect(html.headers.get("content-disposition")).toMatch(/^attachment; filename="evil_.html"/);
    expect(html.headers.get("content-security-policy")).toMatch(/sandbox/);

    expect((await get(q("9"))).status).toBe(404);
    expect((await get(q("1"), other.id)).status).toBe(404);
    expect((await get(q("1"), null)).status).toBe(401);
    for (const bad of ["?account=x&message=18c0ffee00000001&part=1", `?account=${account.id}&message=../x&part=1`, `?account=${account.id}&message=18c0ffee00000001&part=1;x`]) {
      expect((await get(bad)).status).toBe(400);
    }
  });

  it("file names can't break the header; unknown types are downloaded", () => {
    // One quoted name, then one encoded name: nothing in the file name can add a field or a header.
    expect(disposition(false, 'a"; filename=evil.html\r\nX: y')).toMatch(/^attachment; filename="[^"\\;\r\n]*"; filename\*=UTF-8''[^\s;"]*$/);
    expect(servedType("image/svg+xml")).toEqual({ type: "application/octet-stream", inline: false });
    expect(servedType("application/pdf").inline).toBe(false);
    expect(servedType("image/jpeg")).toEqual({ type: "image/jpeg", inline: true });
    expect(servedType("image/jpg")).toEqual({ type: "image/jpeg", inline: true });
  });
});

describe("a long thread fits one response (D70)", () => {
  it("keeps the newest messages whole and shortens older ones that don't fit", async () => {
    const { fitThread } = await import("@/server/thread-fit");
    const msg = (id: string, html: string): ThreadMessage => ({ id, from: { name: null, email: null }, to: null, cc: null, sentAt: "", text: null, html, isSentByUser: false });
    const big = `<p>${"word ".repeat(60_000)}</p>`; // about 300 KB
    const out = fitThread([msg("old", big), msg("mid", big), msg("new", big)], 700_000);
    expect(out.map((m) => Boolean(m.shortened))).toEqual([true, false, false]);
    expect(out[2].html).toBe(big);
    expect(out[0].html).toBeNull();
    expect(out[0].text!.length).toBeLessThanOrEqual(20_001);
    expect(out[0].text).toMatch(/^word word/);
    const small = fitThread([msg("a", "<p>hi</p>")]);
    expect(small[0]).not.toHaveProperty("shortened");
  });
});
