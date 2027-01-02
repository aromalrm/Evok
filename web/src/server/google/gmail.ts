import "server-only";
import { randomBytes } from "node:crypto";
import { GMAIL_COST, type GmailBudget } from "./budget";
import { fetchWithBackoff, isGmailRateLimit, toGoogleError, type GoogleApiError, type Sleep } from "./fetch";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
/** D108: emails with files go up as raw MIME through Gmail's upload endpoint (up to 35 MB, no base64 in JSON). */
const UPLOAD_BASE = "https://gmail.googleapis.com/upload/gmail/v1/users/me";

export type GmailHeader = { name: string; value: string };
export type GmailPart = {
  partId?: string;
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
  /** Gmail's short plain-text preview of the message (HTML entities escaped). */
  snippet?: string;
  payload?: GmailPart;
};
export type GmailThread = { id: string; historyId?: string; messages?: GmailMessage[] };

/** Returns a valid access token; `forceRefresh` after a 401. */
export type TokenProvider = (forceRefresh?: boolean) => Promise<string>;

export type GmailLabel = { id: string; name: string; type?: string };

/** A message in a history record; Gmail includes its labels after the change. */
type HistoryMessageRef = { message?: { id: string; threadId: string; labelIds?: string[] }; labelIds?: string[] };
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
    /** `retries`: how many times a busy answer from Gmail is retried (default 4, about 8 s). */
    /** `budget` (D84): counts each call's quota units first, and refuses once this inbox's minute is used. */
    private opts: {
      fetch?: typeof fetch;
      sleep?: Sleep;
      retries?: number;
      budget?: GmailBudget;
      /** D97: spaces this inbox's calls out to stay under Gmail's per-second rate. */
      pace?: (units: number) => Promise<void>;
      /** D87: told when Gmail says "too many requests", so the inbox cools down. */
      onRateLimit?: (err: GoogleApiError) => Promise<void>;
    } = {},
  ) {}

  private refused: GoogleApiError | null = null;

  private async request<T>(
    units: number,
    method: "GET" | "POST",
    path: string,
    params: Record<string, string | string[] | undefined> = {},
    body?: unknown,
    retries?: number,
    upload?: { contentType: string; data: Uint8Array },
  ): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) qs.append(k, one);
    }
    const url = `${upload ? UPLOAD_BASE : BASE}${path}${qs.size ? `?${qs}` : ""}`;
    // D122: once Gmail refuses this inbox, nothing more goes out from this client: each further
    // call would be refused too, and keeps Google's block going.
    if (this.refused) throw this.refused;
    await this.opts.budget?.(units);
    await this.opts.pace?.(units);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (upload) headers["Content-Type"] = upload.contentType;
      else if (body !== undefined) headers["Content-Type"] = "application/json";
      const payload: BodyInit | undefined = upload ? new Uint8Array(upload.data) : body === undefined ? undefined : JSON.stringify(body);
      const res = await fetchWithBackoff(
        url,
        { method, headers, body: payload },
        { ...this.opts, ...(retries === undefined ? {} : { retries }), retryRateLimits: false },
      );
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) {
        const err = await toGoogleError(res);
        if (isGmailRateLimit(err)) {
          this.refused = err;
          await this.opts.onRateLimit?.(err).catch(() => undefined);
        }
        throw err;
      }
      const text = await res.text();
      return (text ? JSON.parse(text) : {}) as T;
    }
    throw new Error("unreachable");
  }

  private get<T>(units: number, path: string, params: Record<string, string | undefined> = {}): Promise<T> {
    return this.request<T>(units, "GET", path, params);
  }

  getProfile() {
    return this.get<{ emailAddress: string; historyId: string }>(GMAIL_COST.getProfile, "/profile");
  }

  listThreads(params: { q?: string; pageToken?: string; maxResults?: number; labelId?: string; includeSpamTrash?: boolean }) {
    return this.get<{ threads?: { id: string }[]; nextPageToken?: string }>(GMAIL_COST.listThreads, "/threads", {
      q: params.q,
      pageToken: params.pageToken,
      maxResults: params.maxResults?.toString(),
      labelIds: params.labelId,
      includeSpamTrash: params.includeSpamTrash === undefined ? undefined : String(params.includeSpamTrash),
    });
  }

  getThread(id: string) {
    return this.get<GmailThread>(GMAIL_COST.getThread, `/threads/${encodeURIComponent(id)}`, { format: "full" });
  }

  /** One message, every part (D70: to find an attachment). */
  getFullMessage(id: string) {
    return this.get<GmailMessage>(GMAIL_COST.getMessage, `/messages/${encodeURIComponent(id)}`, { format: "full" });
  }

  /** An attachment's bytes, base64url in `data` (D70). */
  getAttachment(messageId: string, attachmentId: string) {
    return this.get<{ size?: number; data?: string }>(GMAIL_COST.getAttachment, `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
  }

  /**
   * A thread's headers and previews only, no bodies (D57): far smaller than `format=full`, so the
   * first screen of cards can be shown within seconds of sign-in.
   */
  getThreadHeaders(id: string) {
    return this.request<GmailThread>(GMAIL_COST.getThread, "GET", `/threads/${encodeURIComponent(id)}`, {
      format: "metadata",
      metadataHeaders: ["From", "To", "Cc", "Subject", "List-Unsubscribe", "List-Id", "Precedence", "Auto-Submitted"],
    });
  }

  /** Changes since `startHistoryId`. Throws GoogleApiError 404 when that id is too old. */
  listHistory(startHistoryId: string, pageToken?: string) {
    return this.get<GmailHistoryPage>(GMAIL_COST.listHistory, "/history", { startHistoryId, pageToken, maxResults: "500" });
  }

  /** Starts (or renews) push notifications to a Pub/Sub topic. */
  watch(topicName: string) {
    return this.request<{ historyId: string; expiration: string }>(GMAIL_COST.watch, "POST", "/watch", {}, { topicName });
  }

  /** Stops push notifications (account deletion). */
  stopWatch() {
    return this.request<Record<string, never>>(GMAIL_COST.stop, "POST", "/stop", {}, {}, 0);
  }

  /** Only the headers a reply needs. */
  getMessageHeaders(id: string) {
    return this.request<GmailMessage>(GMAIL_COST.getMessage, "GET", `/messages/${encodeURIComponent(id)}`, {
      format: "metadata",
      metadataHeaders: ["Message-ID", "References", "Reply-To", "From", "To", "Cc", "Subject"],
    });
  }

  /** The unsubscribe headers of one message (M9: read when the user taps Unsubscribe). */
  getUnsubscribeHeaders(id: string) {
    return this.request<GmailMessage>(GMAIL_COST.getMessage, "GET", `/messages/${encodeURIComponent(id)}`, {
      format: "metadata",
      metadataHeaders: ["List-Unsubscribe", "List-Unsubscribe-Post", "From"],
    });
  }

  /**
   * Sends an RFC 2822 message in a thread (or as a new message when threadId is omitted). Never retried on 5xx: a lost response may still
   * have sent the mail, and a second send would deliver it twice.
   */
  sendMessage(raw: string, threadId?: string) {
    return this.request<{ id: string; threadId: string; labelIds?: string[] }>(
      GMAIL_COST.send,
      "POST",
      "/messages/send",
      {},
      threadId ? { raw, threadId } : { raw },
      0,
    );
  }

  /** D108: sends raw MIME bytes (an email with files) as a multipart upload, in `threadId` if given. */
  sendMime(mime: Uint8Array, threadId?: string) {
    const boundary = `evok_up_${randomBytes(12).toString("hex")}`;
    const meta = JSON.stringify(threadId ? { threadId } : {});
    const data = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`, "utf8"),
      Buffer.from(mime),
      Buffer.from(`\r\n--${boundary}--`, "utf8"),
    ]);
    return this.request<{ id: string; threadId: string; labelIds?: string[] }>(
      GMAIL_COST.send,
      "POST",
      "/messages/send",
      { uploadType: "multipart" },
      undefined,
      0,
      { contentType: `multipart/related; boundary=${boundary}`, data },
    );
  }

  modifyThread(id: string, change: { addLabelIds?: string[]; removeLabelIds?: string[] }) {
    return this.request<GmailThread>(GMAIL_COST.modifyThread, "POST", `/threads/${encodeURIComponent(id)}/modify`, {}, change);
  }

  async listLabels(): Promise<GmailLabel[]> {
    return (await this.get<{ labels?: GmailLabel[] }>(GMAIL_COST.listLabels, "/labels")).labels ?? [];
  }

  createLabel(name: string) {
    return this.request<GmailLabel>(GMAIL_COST.createLabel, "POST", "/labels", {}, {
      name,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    });
  }
}
