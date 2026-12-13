import type { GmailMessage, GmailThread } from "@/server/google/gmail";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

let counter = 0;

export function fakeMessage(opts: {
  id?: string;
  threadId: string;
  from?: string;
  subject?: string;
  text?: string;
  html?: string;
  labels?: string[];
  at?: Date;
}): GmailMessage {
  const id = opts.id ?? `m${++counter}`;
  const parts = [];
  if (opts.text !== undefined)
    parts.push({ mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { data: b64(opts.text) } });
  if (opts.html !== undefined) parts.push({ mimeType: "text/html", body: { data: b64(opts.html) } });
  return {
    id,
    threadId: opts.threadId,
    labelIds: opts.labels ?? ["INBOX", "UNREAD"],
    internalDate: String((opts.at ?? new Date("2026-12-01T10:00:00Z")).getTime()),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: opts.from ?? '"Ada Lovelace" <ada@example.com>' },
        { name: "To", value: "me@example.com" },
        { name: "Subject", value: opts.subject ?? "Hello" },
      ],
      parts,
    },
  };
}

/**
 * A fake Gmail + Google token endpoint behind `fetch`. Records every request so tests can
 * assert that nothing but reads happened (no send, archive or delete).
 */
export function fakeGoogle(threads: GmailThread[], opts: { pageSize?: number; historyId?: string } = {}) {
  const requests: { method: string; url: string }[] = [];
  const pageSize = opts.pageSize ?? 2;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    requests.push({ method, url: url.href });
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      return json({ access_token: "access-token", expires_in: 3600, scope: "", token_type: "Bearer" });
    }
    if (url.host !== "gmail.googleapis.com" || method !== "GET") return json({ error: "unexpected" }, 500);
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/profile") return json({ emailAddress: "me@example.com", historyId: opts.historyId ?? "1000" });
    if (path === "/threads") {
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const slice = threads.slice(start, start + pageSize);
      const next = start + pageSize < threads.length ? String(start + pageSize) : undefined;
      return json({ threads: slice.map((t) => ({ id: t.id })), nextPageToken: next });
    }
    const m = /^\/threads\/(.+)$/.exec(path);
    if (m) {
      const t = threads.find((x) => x.id === decodeURIComponent(m[1]));
      return t ? json(t) : json({ error: { status: "NOT_FOUND" } }, 404);
    }
    return json({ error: "unexpected" }, 500);
  }) as typeof fetch;
  return { fetch: fetchFn, requests };
}
