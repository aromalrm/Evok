import "server-only";
import { fetchWithBackoff, toGoogleError, type Sleep } from "./fetch";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export type GmailHeader = { name: string; value: string };
export type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};
export type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  historyId?: string;
  payload?: GmailPart;
};
export type GmailThread = { id: string; historyId?: string; messages?: GmailMessage[] };

/** Returns a valid access token; `forceRefresh` after a 401. */
export type TokenProvider = (forceRefresh?: boolean) => Promise<string>;

export type GmailLabel = { id: string; name: string; type?: string };

type HistoryMessageRef = { message?: { id: string; threadId: string } };
export type GmailHistoryRecord = {
  id: string;
  messages?: { id: string; threadId: string }[];
  messagesAdded?: HistoryMessageRef[];
  messagesDeleted?: HistoryMessageRef[];
  labelsAdded?: HistoryMessageRef[];
  labelsRemoved?: HistoryMessageRef[];
};
export type GmailHistoryPage = { history?: GmailHistoryRecord[]; nextPageToken?: string; historyId: string };

/** Gmail calls used by sync and triage actions. Sending arrives in M5. */
export class GmailClient {
  constructor(
    private token: TokenProvider,
    private opts: { fetch?: typeof fetch; sleep?: Sleep } = {},
  ) {}

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    params: Record<string, string | undefined> = {},
    body?: unknown,
  ): Promise<T> {
    const qs = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const url = `${BASE}${path}${qs.size ? `?${qs}` : ""}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetchWithBackoff(
        url,
        { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
        this.opts,
      );
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw await toGoogleError(res);
      return (await res.json()) as T;
    }
    throw new Error("unreachable");
  }

  private get<T>(path: string, params: Record<string, string | undefined> = {}): Promise<T> {
    return this.request<T>("GET", path, params);
  }

  getProfile() {
    return this.get<{ emailAddress: string; historyId: string }>("/profile");
  }

  listThreads(params: { q?: string; pageToken?: string; maxResults?: number }) {
    return this.get<{ threads?: { id: string }[]; nextPageToken?: string }>("/threads", {
      q: params.q,
      pageToken: params.pageToken,
      maxResults: params.maxResults?.toString(),
    });
  }

  getThread(id: string) {
    return this.get<GmailThread>(`/threads/${encodeURIComponent(id)}`, { format: "full" });
  }

  /** Changes since `startHistoryId`. Throws GoogleApiError 404 when that id is too old. */
  listHistory(startHistoryId: string, pageToken?: string) {
    return this.get<GmailHistoryPage>("/history", { startHistoryId, pageToken, maxResults: "500" });
  }

  /** Starts (or renews) push notifications to a Pub/Sub topic. */
  watch(topicName: string) {
    return this.request<{ historyId: string; expiration: string }>("POST", "/watch", {}, { topicName });
  }

  modifyThread(id: string, change: { addLabelIds?: string[]; removeLabelIds?: string[] }) {
    return this.request<GmailThread>("POST", `/threads/${encodeURIComponent(id)}/modify`, {}, change);
  }

  async listLabels(): Promise<GmailLabel[]> {
    return (await this.get<{ labels?: GmailLabel[] }>("/labels")).labels ?? [];
  }

  createLabel(name: string) {
    return this.request<GmailLabel>("POST", "/labels", {}, {
      name,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    });
  }
}
