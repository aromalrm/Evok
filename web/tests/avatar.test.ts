import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { users } from "@/db/schema";
import { deleteAccount } from "@/server/account-deletion";
import { MAX_AVATAR_BYTES, sniffImage } from "@/server/avatar";
import { GmailClient } from "@/server/google/gmail";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const { GET: getPhoto, PUT: putPhoto, DELETE: deletePhoto } = await import("@/app/api/me/avatar/route");
const { GET: getMe } = await import("@/app/api/me/route");

const STORAGE = "https://proj.supabase.co";
const KEY = "sb_secret_test";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 7]);

/** A fake Supabase Storage: objects by path, and every request it saw. */
function fakeStorage() {
  const objects = new Map<string, Uint8Array>();
  const calls: { method: string; path: string; apikey: string | null; auth: string | null; upsert: string | null }[] = [];
  let failWith = 0;
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const h = new Headers(init?.headers);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, apikey: h.get("apikey"), auth: h.get("authorization"), upsert: h.get("x-upsert") });
    if (url.origin !== STORAGE) return new Response("unexpected host", { status: 599 });
    if (failWith) return new Response("{}", { status: failWith });
    if (h.get("apikey") !== KEY) return new Response("{}", { status: 401 });
    const path = url.pathname.replace("/storage/v1/object/", "");
    if (method === "POST") {
      objects.set(path, new Uint8Array(init!.body as Uint8Array));
      return Response.json({ Key: path });
    }
    if (method === "DELETE") return objects.delete(path) ? Response.json({}) : Response.json({ error: "not_found" }, { status: 400 });
    const o = objects.get(path);
    return o ? new Response(o as BodyInit) : Response.json({ error: "not_found" }, { status: 400 });
  });
  return { fetch: fetchFn, objects, calls, fail: (status: number) => (failWith = status) };
}

const BASE = "http://localhost:3000";
async function req(userId: string | null, init: RequestInit = {}, path = "/api/me/avatar") {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const upload = (userId: string | null, body: Uint8Array, type = "image/png") => req(userId, { method: "PUT", body: body as BodyInit, headers: { "Content-Type": type } });

let storage: ReturnType<typeof fakeStorage>;
beforeEach(async () => {
  db = await createTestDb();
  storage = fakeStorage();
  vi.stubGlobal("fetch", storage.fetch);
  vi.stubEnv("SUPABASE_URL", `${STORAGE}/`);
  vi.stubEnv("SUPABASE_SECRET_KEY", KEY);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sniffImage", () => {
  it("knows JPEG, PNG and WebP by their bytes, and nothing else", () => {
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffImage(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});

describe("/api/me/avatar", () => {
  it("needs a session", async () => {
    expect((await getPhoto(await req(null))).status).toBe(401);
    expect((await putPhoto(await upload(null, PNG))).status).toBe(401);
    expect((await deletePhoto(await req(null, { method: "DELETE" }))).status).toBe(401);
    expect(storage.calls).toEqual([]);
  });

  it("uploads to the private bucket under the user's id, then serves it back with a versioned URL", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await putPhoto(await upload(user.id, PNG));
    expect(res.status).toBe(200);
    const { avatarUrl } = (await res.json()) as { avatarUrl: string };
    expect(avatarUrl).toMatch(/^\/api\/me\/avatar\?v=\d+$/);
    expect(storage.calls).toEqual([{ method: "POST", path: `/storage/v1/object/avatars/${user.id}`, apikey: KEY, auth: `Bearer ${KEY}`, upsert: "true" }]);

    const me = (await (await getMe(await req(user.id, {}, "/api/me"))).json()) as { user: { avatarUrl: string }; photoUpload: boolean };
    expect(me.user.avatarUrl).toBe(avatarUrl);
    expect(me.photoUpload).toBe(true);

    const photo = await getPhoto(await req(user.id, {}, avatarUrl));
    expect(photo.status).toBe(200);
    expect(photo.headers.get("content-type")).toBe("image/png");
    expect(photo.headers.get("cache-control")).toMatch(/^private/);
    expect(photo.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(PNG);
  });

  it("each user reaches only their own photo", async () => {
    const a = await createUser(db, "a@example.com");
    const b = await createUser(db, "b@example.com");
    await putPhoto(await upload(a.user.id, PNG));
    expect((await getPhoto(await req(b.user.id))).status).toBe(404);
    expect(storage.objects.size).toBe(1);
  });

  it("checks the bytes, not the Content-Type: SVG, HTML and junk are refused", async () => {
    const { user } = await createUser(db, "me@example.com");
    const svg = new TextEncoder().encode("<svg onload=alert(1)>");
    expect((await putPhoto(await upload(user.id, svg, "image/png"))).status).toBe(415);
    expect((await putPhoto(await upload(user.id, new Uint8Array(), "image/png"))).status).toBe(415);
    expect(storage.calls).toEqual([]);
    // A real JPEG labelled as something else is stored as what it is.
    expect((await putPhoto(await upload(user.id, JPEG, "text/html"))).status).toBe(200);
    expect((await getPhoto(await req(user.id))).headers.get("content-type")).toBe("image/jpeg");
  });

  it("refuses photos over 200 KB, with or without Content-Length", async () => {
    const { user } = await createUser(db, "me@example.com");
    const big = new Uint8Array(MAX_AVATAR_BYTES + 1);
    big.set(PNG);
    expect((await putPhoto(await req(user.id, { method: "PUT", body: big as BodyInit, headers: { "content-length": String(big.length) } }))).status).toBe(413);
    // Chunked: no Content-Length.
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(big.subarray(0, 150_000));
        c.enqueue(big.subarray(150_000));
        c.close();
      },
    });
    const chunked = await putPhoto(await req(user.id, { method: "PUT", body: stream, duplex: "half" } as RequestInit));
    expect(chunked.status).toBe(413);
    expect(await chunked.json()).toEqual({ error: "image_too_large" });
    expect(storage.calls).toEqual([]);
  });

  it("removes the photo; removing twice is fine", async () => {
    const { user } = await createUser(db, "me@example.com");
    await putPhoto(await upload(user.id, WEBP, "image/webp"));
    const res = await deletePhoto(await req(user.id, { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatarUrl: null });
    expect(storage.objects.size).toBe(0);
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0].avatarUpdatedAt).toBeNull();
    expect((await deletePhoto(await req(user.id, { method: "DELETE" }))).status).toBe(200);
    expect((await getPhoto(await req(user.id))).status).toBe(404);
  });

  it("a Storage failure is a 500 with a safe label and leaves the user's record unchanged", async () => {
    const { user } = await createUser(db, "me@example.com");
    storage.fail(503);
    const res = await putPhoto(await upload(user.id, PNG));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error", ref: "StorageError" });
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0].avatarUpdatedAt).toBeNull();
  });

  it("is off, and says so, without the storage settings", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    const { user } = await createUser(db, "me@example.com");
    expect((await putPhoto(await upload(user.id, PNG))).status).toBe(503);
    expect(await (await getPhoto(await req(user.id))).json()).toEqual({ error: "photo_upload_off" });
    const me = (await (await getMe(await req(user.id, {}, "/api/me"))).json()) as { user: { avatarUrl: string | null }; photoUpload: boolean };
    expect(me).toMatchObject({ user: { avatarUrl: null }, photoUpload: false });
    expect(storage.calls).toEqual([]);
  });

  it("is rate limited", async () => {
    const { user } = await createUser(db, "me@example.com");
    for (let i = 0; i < 10; i++) expect((await putPhoto(await upload(user.id, PNG))).status).toBe(200);
    expect((await putPhoto(await upload(user.id, PNG))).status).toBe(429);
  });
});

describe("account deletion", () => {
  const gmail = () => ({ stopWatch: async () => {} }) as unknown as GmailClient;
  const google = (inner: typeof fetch): typeof fetch =>
    (async (input: RequestInfo | URL, init?: RequestInit) =>
      new URL(String(input)).host === "oauth2.googleapis.com" ? new Response("{}") : inner(input, init)) as typeof fetch;

  it("deletes the photo from Storage too", async () => {
    const { user } = await createUser(db, "me@example.com");
    await putPhoto(await upload(user.id, PNG));
    expect(storage.objects.size).toBe(1);
    await deleteAccount(db, user.id, gmail, google(storage.fetch as typeof fetch));
    expect(storage.objects.size).toBe(0);
  });

  it("still deletes the account if Storage is down", async () => {
    const { user } = await createUser(db, "me@example.com");
    storage.fail(503);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteAccount(db, user.id, gmail, google(storage.fetch as typeof fetch))).toEqual({ deleted: true, googleRevoked: true });
    expect(await db.select().from(users)).toEqual([]);
    expect(errors).toHaveBeenCalledWith("photo delete failed during deletion", "StorageError");
    errors.mockRestore();
  });
});
