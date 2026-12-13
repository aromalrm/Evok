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

/** Read-only Gmail calls used by sync. Actions (archive, send) arrive in M2 and M5. */
export class GmailClient {
  constructor(
    private token: TokenProvider,
    private opts: { fetch?: typeof fetch; sleep?: Sleep } = {},
  ) {}

  private async get<T>(path: string, params: Record<string, string | undefined> = {}): Promise<T> {
    const qs = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const url = `${BASE}${path}${qs.size ? `?${qs}` : ""}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      const res = await fetchWithBackoff(url, { headers: { Authorization: `Bearer ${token}` } }, this.opts);
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw await toGoogleError(res);
      return (await res.json()) as T;
    }
    throw new Error("unreachable");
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
}
