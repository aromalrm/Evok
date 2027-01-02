import type { GmailHistoryPage, GmailMessage, GmailThread } from "@/server/google/gmail";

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
  to?: string;
  headers?: { name: string; value: string }[];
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
    // Recent by default, so stored copies fall inside the retention window (D75).
    internalDate: String((opts.at ?? new Date(Date.now() - 3_600_000)).getTime()),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: opts.from ?? '"Ada Lovelace" <ada@example.com>' },
        { name: "To", value: opts.to ?? "me@example.com" },
        { name: "Subject", value: opts.subject ?? "Hello" },
        ...(opts.headers ?? []),
      ],
      parts,
    },
  };
}

function textOf(m: GmailMessage): string {
  const part = m.payload?.parts?.find((p) => p.mimeType === "text/plain");
  return part?.body?.data ? Buffer.from(part.body.data, "base64url").toString("utf8").replace(/&/g, "&amp;").replace(/'/g, "&#39;") : "";
}

/**
 * A fake Gmail + Google token endpoint behind `fetch`. Records every request so tests can
 * assert that nothing but reads happened (no send, archive or delete).
 */
export function fakeGoogle(
  threads: GmailThread[],
  opts: {
    pageSize?: number;
    historyId?: string;
    labels?: { id: string; name: string }[];
    modifyStatus?: number;
    history?: GmailHistoryPage[] | "expired";
    watchExpiration?: number;
    /** Threads Gmail lists for the background (days 8-30, "older_than:") import; the rest are the last 7 days. */
    older?: GmailThread[];
    /** Listed by the 7-day query but missing when fetched, like a thread deleted mid-import. */
    vanished?: string[];
  } = {},
) {
  const requests: { method: string; url: string; body?: unknown }[] = [];
  const labels = [...(opts.labels ?? [])];
  const sent: { raw: string; threadId: string; decoded: string; upload?: boolean }[] = [];
  const revoked: string[] = [];
  const state = { stopped: false, revokeStatus: 200, sendStatus: 200, modifyStatus: opts.modifyStatus ?? 200, history: opts.history ?? [], historyId: opts.historyId ?? "1000" };
  const pageSize = opts.pageSize ?? 2;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : undefined;
    requests.push({ method, url: url.href, body });
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      return json({ access_token: "access-token", expires_in: 3600, scope: "", token_type: "Bearer" });
    }
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/revoke") {
      if (state.revokeStatus !== 200) return json({ error: "server_error" }, state.revokeStatus);
      revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? "");
      return json({});
    }
    if (url.host !== "gmail.googleapis.com") return json({ error: "unexpected" }, 500);
    // D108: an email with files, sent as a multipart upload (JSON metadata, then the raw MIME).
    if (url.pathname === "/upload/gmail/v1/users/me/messages/send" && method === "POST") {
      if (state.sendStatus !== 200) return json({ error: { status: "ERR" } }, state.sendStatus);
      if (url.searchParams.get("uploadType") !== "multipart") return json({ error: "bad upload" }, 400);
      const type = new Headers(init?.headers).get("content-type") ?? "";
      const boundary = /boundary=(\S+)/.exec(type)?.[1];
      const all = Buffer.from(init?.body as Uint8Array).toString("utf8");
      if (!boundary) return json({ error: "no boundary" }, 400);
      const [, metaPart, mimePart] = all.split(`--${boundary}`);
      const meta = JSON.parse(metaPart.split("\r\n\r\n")[1].trim()) as { threadId?: string };
      const decoded = mimePart.slice(mimePart.indexOf("\r\n\r\n") + 4).replace(/\r\n$/, "");
      sent.push({ raw: Buffer.from(decoded).toString("base64url"), threadId: meta.threadId as string, decoded, upload: true });
      return json({ id: `sent${sent.length}`, threadId: meta.threadId ?? "new", labelIds: ["SENT"] });
    }
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/labels" && method === "GET") return json({ labels });
    if (path === "/labels" && method === "POST") {
      const label = { id: `Label_${labels.length + 1}`, name: (body as { name: string }).name };
      labels.push(label);
      return json(label);
    }
    const modify = /^\/threads\/(.+)\/modify$/.exec(path);
    if (modify && method === "POST") {
      if (state.modifyStatus !== 200) return json({ error: { status: "ERR" } }, state.modifyStatus);
      const t = threads.find((x) => x.id === decodeURIComponent(modify[1]));
      if (!t) return json({ error: { status: "NOT_FOUND" } }, 404);
      const change = body as { addLabelIds?: string[]; removeLabelIds?: string[] };
      for (const m of t.messages ?? []) {
        const set = new Set(m.labelIds ?? []);
        change.removeLabelIds?.forEach((l) => set.delete(l));
        change.addLabelIds?.forEach((l) => set.add(l));
        m.labelIds = [...set];
      }
      // Like Gmail: each change is a new history record, and the thread's version moves to it.
      if (t.historyId) t.historyId = String(Number(t.historyId) + 1);
      return json(t);
    }
    if (path === "/messages/send" && method === "POST") {
      if (state.sendStatus !== 200) return json({ error: { status: "ERR" } }, state.sendStatus);
      const { raw, threadId } = body as { raw: string; threadId: string };
      const decoded = Buffer.from(raw, "base64url").toString("utf8");
      sent.push({ raw, threadId, decoded });
      const t = threads.find((x) => x.id === threadId);
      const id = `sent${sent.length}`;
      const text = Buffer.from(decoded.split("\r\n\r\n").slice(1).join("").replace(/\r\n/g, ""), "base64").toString("utf8");
      t?.messages?.push(fakeMessage({ id, threadId, from: "me@example.com", text, labels: ["SENT"], at: new Date() }));
      return json({ id, threadId, labelIds: ["SENT"] });
    }
    if (path === "/stop" && method === "POST") {
      state.stopped = true;
      return new Response(null, { status: 204 });
    }
    if (path === "/watch" && method === "POST") {
      return json({ historyId: state.historyId, expiration: String(opts.watchExpiration ?? Date.UTC(2026, 11, 20)) });
    }
    if (method !== "GET") return json({ error: "unexpected" }, 500);
    if (path === "/profile") return json({ emailAddress: "me@example.com", historyId: state.historyId });
    if (path === "/history") {
      if (state.history === "expired") return json({ error: { status: "NOT_FOUND" } }, 404);
      const i = Number(url.searchParams.get("pageToken") ?? 0);
      const page = state.history[i] ?? { historyId: state.historyId };
      return json({ ...page, nextPageToken: i + 1 < state.history.length ? String(i + 1) : undefined });
    }
    if (path === "/threads") {
      const older = (url.searchParams.get("q") ?? "").includes("older_than:");
      let listed: GmailThread[] = older ? (opts.older ?? []) : [...threads, ...(opts.vanished ?? []).map((id) => ({ id }))];
      // Folders (D61): labelIds keeps threads with that label; spam and trash only when asked for.
      const label = url.searchParams.get("labelIds");
      const has = (t: GmailThread, l: string) => (t.messages ?? []).some((m) => (m.labelIds ?? []).includes(l));
      if (label) listed = listed.filter((t) => has(t, label));
      if (url.searchParams.get("includeSpamTrash") === "false") listed = listed.filter((t) => !has(t, "SPAM") && !has(t, "TRASH"));
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const size = Math.min(pageSize, Number(url.searchParams.get("maxResults")) || pageSize);
      const slice = listed.slice(start, start + size);
      const next = start + size < listed.length ? String(start + size) : undefined;
      return json({ threads: slice.map((t) => ({ id: t.id })), nextPageToken: next });
    }
    const msg = /^\/messages\/(.+)$/.exec(path);
    if (msg) {
      const found = threads.flatMap((t) => t.messages ?? []).find((x) => x.id === decodeURIComponent(msg[1]));
      return found ? json(found) : json({ error: { status: "NOT_FOUND" } }, 404);
    }
    const m = /^\/threads\/(.+)$/.exec(path);
    if (m) {
      const t = [...threads, ...(opts.older ?? [])].find((x) => x.id === decodeURIComponent(m[1]));
      if (!t) return json({ error: { status: "NOT_FOUND" } }, 404);
      if (url.searchParams.get("format") === "metadata") {
        // Headers and Gmail's preview only, like the real API: no body parts.
        return json({
          ...t,
          messages: (t.messages ?? []).map((msg) => ({
            ...msg,
            snippet: textOf(msg).slice(0, 100),
            payload: { mimeType: msg.payload?.mimeType, headers: msg.payload?.headers },
          })),
        });
      }
      return json(t);
    }
    return json({ error: "unexpected" }, 500);
  }) as typeof fetch;
  return { fetch: fetchFn, requests, labels, state, sent, revoked };
}
