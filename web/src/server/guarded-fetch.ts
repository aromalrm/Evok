import "server-only";
import { lookup as systemLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { isPrivateAddress, isSafeUnsubscribeUrl } from "./unsubscribe";

/**
 * Fetching from addresses chosen by other people (company logos D68, email pictures D70) without
 * letting them reach Evok's own network: only public web addresses, the connection's own DNS
 * answer is checked (so a name can't be re-pointed after the check), every redirect is checked
 * again, and time and size are capped.
 */

export type GuardDeps = { fetch: typeof fetch; isPublic: (url: URL) => Promise<boolean> };
export const DEFAULT_TIMEOUT_MS = 3000;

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

/** GET with the pinned, public-only lookup above; answers like `fetch` (no redirects followed). */
export const pinnedFetch = ((input: string | URL, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(String(input));
    const request = url.protocol === "http:" ? httpRequest : httpsRequest;
    const req = request(
      url,
      { method: "GET", headers: init?.headers as Record<string, string>, lookup: publicOnlyLookup() as never, timeout: DEFAULT_TIMEOUT_MS * 2, signal: init?.signal ?? undefined },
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


/** A public web address: https (any public host), or plain http on its normal port when allowed. */
export function isPublicWebUrl(url: URL, allowHttp = false): boolean {
  if (url.protocol === "https:") return isSafeUnsubscribeUrl(url);
  if (url.protocol !== "http:" || !allowHttp || url.port) return false;
  try {
    return isSafeUnsubscribeUrl(new URL(`https://${url.host}${url.pathname}${url.search}`)) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export type GuardOptions = { accept: string; allowHttp?: boolean; timeoutMs?: number };

/** GET a public web address, following at most 3 redirects, each one checked again. */
export async function safeFetch(href: string, deps: GuardDeps, opts: GuardOptions): Promise<{ res: Response; url: URL } | null> {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  for (let hop = 0; hop < 4; hop++) {
    if (!isPublicWebUrl(url, opts.allowHttp) || !(await deps.isPublic(url))) return null;
    let res: Response;
    try {
      res = await deps.fetch(url.href, {
        redirect: "manual",
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        headers: { accept: opts.accept, "user-agent": "Mozilla/5.0 (compatible; Evok/1.0)" },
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

/** Reads at most `max` bytes of a body. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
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
