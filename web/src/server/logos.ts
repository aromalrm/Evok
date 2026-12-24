import "server-only";
import { resolveTxt as systemResolveTxt } from "node:dns/promises";
import { pinnedFetch, readCapped, safeFetch as guardedFetch } from "./guarded-fetch";
import { resolvesToPublic } from "./unsubscribe";

export { publicOnlyLookup } from "./guarded-fetch";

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
const HIT_TTL = 24 * 3600e3;
const MISS_TTL = 6 * 3600e3;
const MAX_CACHE = 1000;

export type LogoDeps = {
  fetch: typeof fetch;
  resolveTxt: (name: string) => Promise<string[][]>;
  isPublic: (url: URL) => Promise<boolean>;
};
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

/** GET for logos: https only, the shared guard. */
function safeFetch(href: string, deps: LogoDeps, accept: string) {
  return guardedFetch(href, deps, { accept: accept === "image/" ? "image/*" : "text/html" });
}
