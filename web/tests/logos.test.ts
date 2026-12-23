import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { logoDomain, logoUrl } from "@/lib/logo-domain";
import { clearLogoCacheForTesting, findLogo, iconLinks, publicOnlyLookup, type LogoDeps } from "@/server/logos";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";

let db: Db;
vi.mock("@/db", () => ({ getDb: () => db, getDbPing: () => null }));
const found = vi.hoisted(() => ({ logo: null as { body: Uint8Array; type: string } | null, asked: [] as string[] }));
vi.mock("@/server/logos", async (orig) => {
  const real = await orig<typeof import("@/server/logos")>();
  return { ...real, findLogo: (d: string, deps?: LogoDeps) => (deps ? real.findLogo(d, deps) : (found.asked.push(d), Promise.resolve(found.logo))) };
});
const route = await import("@/app/api/logo/route");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

beforeEach(async () => {
  db = await createTestDb();
  clearLogoCacheForTesting();
  found.logo = null;
  found.asked = [];
});

describe("logoDomain (D68)", () => {
  it("uses the company's own domain, even from a mail subdomain", () => {
    expect(logoDomain("updates@mail.notion.so")).toBe("notion.so");
    expect(logoDomain("Team <team@supabase.com>".match(/<(.+)>/)![1])).toBe("supabase.com");
    expect(logoDomain("noreply@news.bbc.co.uk")).toBe("bbc.co.uk");
    expect(logoUrl("hi@CodeRabbit.ai")).toBe("/api/logo?d=coderabbit.ai");
  });
  it("gives personal mailboxes and junk no logo", () => {
    for (const e of ["friend@gmail.com", "a@outlook.com", "b@icloud.com", "c@yahoo.co.uk", null, "", "nope", "x@localhost", "x@1.2.3.4", "x@-bad-.com", "x@a..b"]) {
      expect(logoDomain(e)).toBeNull();
    }
  });
});

describe("iconLinks", () => {
  it("puts apple-touch-icon and big icons first, resolves relative links, https only", () => {
    const html = `<link rel="icon" href="/favicon-16.png" sizes="16x16"><link rel="apple-touch-icon" href="/apple.png"><link rel='icon' href='https://cdn.example.com/i.svg'><link rel="mask-icon" href="/m.svg"><link rel="icon" href="http://insecure.example.com/x.png">`;
    expect(iconLinks(html, new URL("https://example.com/home/"))).toEqual(["https://example.com/apple.png", "https://cdn.example.com/i.svg", "https://example.com/favicon-16.png"]);
  });
});

describe("findLogo", () => {
  function deps(routes: Record<string, () => Response>, opts: { txt?: string[][]; privateHosts?: string[] } = {}): LogoDeps & { fetched: string[] } {
    const fetched: string[] = [];
    return {
      fetched,
      fetch: (async (input: string | URL | Request) => {
        const href = String(input);
        fetched.push(href);
        return routes[href]?.() ?? new Response("no", { status: 404 });
      }) as typeof fetch,
      resolveTxt: async () => {
        if (!opts.txt) throw new Error("ENODATA");
        return opts.txt;
      },
      isPublic: async (u: URL) => !(opts.privateHosts ?? []).includes(u.hostname),
    };
  }
  const img = (type: string, body: Uint8Array = PNG) => () => new Response(body as BodyInit, { headers: { "content-type": type } });

  it("prefers the BIMI brand logo (SVG)", async () => {
    const d = deps({ "https://brand.example.com/logo.svg": img("image/svg+xml", new TextEncoder().encode("<svg/>")) }, { txt: [["v=BIMI1; l=https://brand.example.com/logo.svg; a="]] });
    expect((await findLogo("example.com", d))?.type).toBe("image/svg+xml");
  });

  it("falls back to the website's declared icon, then /favicon.ico", async () => {
    const d = deps({
      "https://example.com/": () => new Response(`<link rel="apple-touch-icon" href="/a.png">`, { headers: { "content-type": "text/html" } }),
      "https://example.com/a.png": img("image/png"),
    });
    expect(await findLogo("example.com", d)).toEqual({ body: PNG, type: "image/png" });
    clearLogoCacheForTesting();
    const ico = deps({ "https://example.org/favicon.ico": img("image/vnd.microsoft.icon") });
    expect((await findLogo("example.org", ico))?.type).toBe("image/x-icon");
  });

  it("never fetches private addresses, also after a redirect, and rejects non-images and big files", async () => {
    const d = deps(
      {
        "https://example.com/": () => new Response(null, { status: 302, headers: { location: "https://internal.example.com/" } }),
        "https://example.com/apple-touch-icon.png": img("text/html"),
        "https://example.com/favicon.ico": img("image/png", new Uint8Array(300_000)),
      },
      { privateHosts: ["internal.example.com"] },
    );
    expect(await findLogo("example.com", d)).toBeNull();
    expect(d.fetched).not.toContain("https://internal.example.com/");
  });

  it("remembers answers, including a miss", async () => {
    const d = deps({ "https://example.com/favicon.ico": img("image/png") });
    await findLogo("example.com", d);
    const n = d.fetched.length;
    await findLogo("example.com", d);
    expect(d.fetched.length).toBe(n);
  });
});

describe("GET /api/logo", () => {
  const get = async (q: string, userId?: string) =>
    route.GET(new NextRequest(`http://localhost:3000/api/logo${q}`, userId ? { headers: { cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` } } : {}));

  it("serves the logo with a week's private cache and a sandbox for SVG", async () => {
    const { user } = await createUser(db, "me@example.com");
    found.logo = { body: new TextEncoder().encode("<svg/>"), type: "image/svg+xml" };
    const res = await get("?d=notion.so", user.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800");
    expect(res.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(found.asked).toEqual(["notion.so"]);
  });

  it("404 when there's no logo; 400 for anything but a plain company domain; 401 signed out", async () => {
    const { user } = await createUser(db, "me@example.com");
    expect((await get("?d=example.com", user.id)).status).toBe(404);
    for (const q of ["", "?d=gmail.com", "?d=mail.notion.so", "?d=127.0.0.1", "?d=localhost", "?d=a%2Fb.com"]) {
      expect((await get(q, user.id)).status).toBe(400);
    }
    expect((await get("?d=notion.so")).status).toBe(401);
    expect(found.asked).toEqual(["example.com"]);
  });
});

describe("logo security headers", () => {
  it("next.config gives /api/logo a sandboxed policy after the site-wide one, so it wins", async () => {
    const { headerRules, LOGO_CSP } = await import("@/lib/security-headers");
    const rules = headerRules();
    expect(rules.map((r) => r.source)).toEqual(["/(.*)", "/api/logo"]);
    expect(rules[1].headers).toEqual([{ key: "Content-Security-Policy", value: LOGO_CSP }]);
    expect(LOGO_CSP).toMatch(/default-src 'none'.*sandbox/);
    expect(LOGO_CSP).not.toMatch(/script-src/);
  });
});

describe("publicOnlyLookup (DNS rebinding)", () => {
  type Addr = { address: string; family: number };
  const run = (answer: Addr[], all = false) =>
    new Promise<{ err: string | null; result: unknown }>((done) => {
      const lookup = publicOnlyLookup((_h, _o, cb) => cb(null, answer as never));
      lookup("logo.example.com", { all }, (err, address) => done({ err: err?.message ?? null, result: address }));
    });

  it("connects only to the public address it checked", async () => {
    expect(await run([{ address: "93.184.216.34", family: 4 }])).toEqual({ err: null, result: "93.184.216.34" });
    expect((await run([{ address: "93.184.216.34", family: 4 }], true)).result).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("refuses when any answer is private, so a re-pointed name can't get through", async () => {
    for (const bad of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fd00::1"]) {
      expect((await run([{ address: "93.184.216.34", family: 4 }, { address: bad, family: bad.includes(":") ? 6 : 4 }])).err).toBe("address not public");
    }
    expect((await run([])).err).toBe("address not public");
  });
});
