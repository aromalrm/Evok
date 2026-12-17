import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

/** Loads public/sw.js with a fake service-worker global, a fake Cache Storage and a fake network. */
function loadWorker(network: (req: Request) => Promise<Response>) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const store = new Map<string, Response>();
  const keyOf = (r: Request | string) => (typeof r === "string" ? new URL(r, "https://evok.test").href : r.url);
  const cache = {
    addAll: async (urls: string[]) => urls.forEach((u) => store.set(keyOf(u), new Response(`cached ${u}`))),
    put: async (r: Request | string, res: Response) => void store.set(keyOf(r), res),
  };
  const self = {
    location: { origin: "https://evok.test" },
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: {},
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self,
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async (r: Request | string) => store.get(keyOf(r))?.clone() },
    fetch: network,
    URL,
    Response,
  });

  /** Dispatches a fetch event; returns the response the worker chose, or null if it let it through. */
  async function request(url: string, init: { method?: string; mode?: string } = {}) {
    const box: { p: Promise<Response> | null } = { p: null };
    const req = Object.assign(new Request(url, { method: init.method ?? "GET" }), {});
    Object.defineProperty(req, "mode", { value: init.mode ?? "cors" });
    listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => (box.p = p) });
    return box.p ? await box.p : null;
  }
  async function install() {
    let done: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }
  return { request, install, store };
}

const offline = async () => {
  throw new TypeError("Failed to fetch");
};

describe("service worker offline shell (M11)", () => {
  it("never touches API calls, other sites or non-GET requests", async () => {
    const sw = loadWorker(offline);
    await sw.install();
    expect(await sw.request("https://evok.test/api/feed")).toBeNull();
    expect(await sw.request("https://evok.test/api/threads/x", { mode: "navigate" })).toBeNull();
    expect(await sw.request("https://evok.test/", { method: "POST", mode: "navigate" })).toBeNull();
    expect(await sw.request("https://other.example/app.js")).toBeNull();
    expect([...sw.store.keys()].some((k) => k.includes("/api/"))).toBe(false);
  });

  it("serves the cached shell when a page load fails offline", async () => {
    const sw = loadWorker(offline);
    await sw.install();
    const res = await sw.request("https://evok.test/?thread=abc", { mode: "navigate" });
    expect(await res!.text()).toBe("cached /");
  });

  it("online, loads pages from the network and refreshes the cached shell", async () => {
    const sw = loadWorker(async () => new Response("fresh page"));
    await sw.install();
    const res = await sw.request("https://evok.test/", { mode: "navigate" });
    expect(await res!.text()).toBe("fresh page");
    expect(await sw.store.get("https://evok.test/")!.clone().text()).toBe("fresh page");
  });

  it("caches hashed build assets after the first load", async () => {
    let calls = 0;
    const sw = loadWorker(async () => new Response(`asset ${++calls}`));
    const first = await sw.request("https://evok.test/_next/static/chunks/app-123.js");
    const second = await sw.request("https://evok.test/_next/static/chunks/app-123.js");
    expect(await first!.text()).toBe("asset 1");
    expect(await second!.text()).toBe("asset 1");
    expect(calls).toBe(1);
  });
});
