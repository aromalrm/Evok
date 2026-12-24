import "server-only";
import { lookup as systemLookup, type LookupAddress } from "node:dns";
import { resolveTxt as systemResolveTxt } from "node:dns/promises";
import { request } from "node:https";
import { Readable } from "node:stream";
import { isPrivateAddress, isSafeUnsubscribeUrl, resolvesToPublic } from "./unsubscribe";

/**
 * D68: a company's logo for its emails. First the verified brand logo it publishes for email
 * (BIMI, a DNS record), then the icon its website declares, then /favicon.ico. Evok's server
 * fetches it, so no outside logo service learns who writes to the user. Only public https
 * addresses are fetched (the connection's own DNS answer is checked, so a name can't be
 * re-pointed after the check), every redirect is checked, and size and time are capped.
 * Nothing here is stored; a small in-memory cache saves repeat fetches.
 */

export type Logo = { body: Uint8Array; type: string };

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/vnd.microsoft.icon", "image/svg+xml"]);
const MAX_IMAGE_BYTES = 200_000;
const MAX_HTML_BYTES = 400_000;
const TIMEOUT_MS = 3000;
const HIT_TTL = 24 * 3600e3;
const MISS_TTL = 6 * 3600e3;
const MAX_CACHE = 1000;

export type LogoDeps = {
  fetch: typeof fetch;
  resolveTxt: (name: string) => Promise<string[][]>;
  isPublic: (url: URL) => Promise<boolean>;
};
type LookupFn = (host: string, opts: { all: true; verbatim: true }, cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;
type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A DNS lookup for the connection itself that only ever answers with public addresses. The check
 * and the connection use the same answer, so a name can't pass as public and then be re-pointed
 * at a private address (DNS rebinding).
 */
export function publicOnlyLookup(dnsLookup: LookupFn = systemLookup as unknown as LookupFn) {
  return (hostname: string, options: { all?: boolean }, callback: LookupCallback) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err, []);
      if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
        return callback(Object.assign(new Error("address not public"), { code: "EPRIVATE" }), []);
      }
      if (options?.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

/** GET over https with the pinned, public-only lookup above; answers like `fetch` (no redirects followed). */
const pinnedFetch = ((input: string | URL, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(String(input));
    const req = request(
      url,
      { method: "GET", headers: init?.headers as Record<string, string>, lookup: publicOnlyLookup() as never, timeout: TIMEOUT_MS, signal: init?.signal ?? undefined },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 599) {
          res.destroy();
          return reject(new Error("bad status"));
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
        const body = status === 204 || status === 304 ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>);
        resolve(new Response(body, { status, headers }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  })) as typeof fetch;

const defaults: LogoDeps = { fetch: pinnedFetch, resolveTxt: systemResolveTxt, isPublic: resolvesToPublic };

const cache = new Map<string, { logo: Logo | null; until: number }>();

export function clearLogoCacheForTesting() {
  cache.clear();
}

export function findLogo(domain: string, deps: LogoDeps = defaults, now = Date.now()): Promise<Logo | null> {
  return cached(domain, now, async () => (await fromBimi(domain, deps)) ?? (await fromWebsite(domain, deps)));
}

/**
 * D69: a GitHub app's own logo ("vercel" → Vercel's), as GitHub shows it on the app's page,
 * github.com/apps/<name>. The image is fetched the same careful way as any logo.
 */
export function findAppLogo(app: string, deps: LogoDeps = defaults, now = Date.now()): Promise<Logo | null> {
  return cached(`app:${app}`, now, async () => {
    const page = await safeFetch(`https://github.com/apps/${encodeURIComponent(app)}`, deps, "text/html");
    if (!page) return null;
    const html = new TextDecoder().decode(await readCapped(page.res, MAX_HTML_BYTES));
    const avatar = /https:\/\/avatars\.githubusercontent\.com\/(?:in|ml)\/\d+/.exec(html)?.[0];
    return avatar ? fetchImage(`${avatar}?s=200`, deps, false) : null;
  });
}

async function cached(key: string, now: number, look: () => Promise<Logo | null>): Promise<Logo | null> {
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.logo;
  let logo: Logo | null = null;
  try {
    logo = await look();
  } catch {
    logo = null;
  }
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, { logo, until: now + (logo ? HIT_TTL : MISS_TTL) });
  return logo;
}

/** BIMI: `default._bimi.<domain>` TXT "v=BIMI1; l=https://…/logo.svg". */
async function fromBimi(domain: string, deps: LogoDeps): Promise<Logo | null> {
  let records: string[][];
  try {
    records = await deps.resolveTxt(`default._bimi.${domain}`);
  } catch {
    return null;
  }
  for (const parts of records) {
    const txt = parts.join("");
    if (!/^\s*v=BIMI1\s*(;|$)/i.test(txt)) continue;
    const l = /(?:^|;)\s*l=([^;\s]+)/i.exec(txt)?.[1];
    if (!l) continue;
    const logo = await fetchImage(l, deps, true);
    if (logo) return logo;
  }
  return null;
}

/** The website's own icon: apple-touch-icon first (large), then any declared icon, then /favicon.ico. */
async function fromWebsite(domain: string, deps: LogoDeps): Promise<Logo | null> {
  const page = await safeFetch(`https://${domain}/`, deps, "text/html");
  const candidates: string[] = [];
  if (page) {
    const html = new TextDecoder().decode(await readCapped(page.res, MAX_HTML_BYTES)).slice(0, MAX_HTML_BYTES);
    const icons = iconLinks(html, page.url);
    candidates.push(...icons);
  }
  candidates.push(`https://${domain}/apple-touch-icon.png`, `https://${domain}/favicon.ico`);
  for (const url of [...new Set(candidates)].slice(0, 5)) {
    const logo = await fetchImage(url, deps, false);
    if (logo) return logo;
  }
  return null;
}

/** `<link rel="…icon…" href>` in the page, biggest and apple-touch first. */
export function iconLinks(html: string, base: URL): string[] {
  const found: { url: string; score: number }[] = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const t = tag[0];
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(t)?.[1]?.toLowerCase() ?? "";
    if (!/\bicon\b|apple-touch-icon/.test(rel) || /mask-icon/.test(rel)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(t);
    const raw = href?.[1] ?? href?.[2] ?? href?.[3];
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw.replace(/&amp;/g, "&"), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    const size = Number(/\bsizes\s*=\s*["']?(\d+)x\d+/i.exec(t)?.[1] ?? 0);
    const score = (rel.includes("apple-touch-icon") ? 1000 : 0) + (size || (url.pathname.endsWith(".svg") ? 512 : 32));
    found.push({ url: url.href, score });
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.url);
}

async function fetchImage(href: string, deps: LogoDeps, svgOnly: boolean): Promise<Logo | null> {
  const got = await safeFetch(href, deps, "image/");
  if (!got) return null;
  const type = (got.res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(type) || (svgOnly && type !== "image/svg+xml")) {
    void got.res.body?.cancel().catch(() => {});
    return null;
  }
  const body = await readCapped(got.res, MAX_IMAGE_BYTES + 1);
  if (body.length === 0 || body.length > MAX_IMAGE_BYTES) return null;
  return { body, type: type === "image/vnd.microsoft.icon" ? "image/x-icon" : type };
}

/** GET a public https URL, following at most 3 redirects, each one checked again. */
async function safeFetch(href: string, deps: LogoDeps, accept: string): Promise<{ res: Response; url: URL } | null> {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  for (let hop = 0; hop < 4; hop++) {
    if (!isSafeUnsubscribeUrl(url) || !(await deps.isPublic(url))) return null;
    let res: Response;
    try {
      res = await deps.fetch(url.href, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: accept === "image/" ? "image/*" : "text/html", "user-agent": "Mozilla/5.0 (compatible; EvokLogo/1.0)" },
      });
    } catch {
      return null;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      void res.body?.cancel().catch(() => {});
      if (!loc) return null;
      try {
        url = new URL(loc, url);
      } catch {
        return null;
      }
      continue;
    }
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
    return { res, url };
  }
  return null;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      if (size >= max) {
        void reader.cancel().catch(() => {});
        break;
      }
    }
  } catch {
    /* keep what arrived */
  }
  const out = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const p of parts) {
    const take = Math.min(p.length, out.length - at);
    out.set(p.subarray(0, take), at);
    at += take;
    if (at >= out.length) break;
  }
  return out;
}
