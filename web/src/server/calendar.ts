import "server-only";
import type { Account } from "@/db/schema";
import { fetchWithBackoff, toGoogleError, type GoogleApiError } from "./google/fetch";
import { HttpError } from "./http";
import { cleanRecurrenceId, cleanUid } from "./invite";

/**
 * D120: answering a calendar invite (Yes / Maybe / No) the way Gmail does: through the person's
 * own Google Calendar, where Gmail has already put the invited event. Evok finds the event by the
 * invite's UID, sets only the person's own answer and lets Google tell the organizer.
 *
 * It needs Google's `calendar.events` permission, asked for the first time the person answers
 * (incremental consent), never at sign-in. Nothing is stored: not the event, not the answer.
 */
const BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export const ANSWERS = ["accepted", "tentative", "declined"] as const;
export type Answer = (typeof ANSWERS)[number];
export type InviteStatus =
  | { state: "answered"; answer: Answer }
  | { state: "open" }
  /** The account hasn't given Evok calendar access yet: the app offers to ask. */
  | { state: "needs_permission" }
  /** The event isn't in this calendar (the invite was never added, or was removed). */
  | { state: "not_in_calendar" }
  /** The person organises it, or isn't on its guest list: nothing to answer. */
  | { state: "not_invited" };

export type TokenFor = (account: Pick<Account, "id" | "refreshTokenEnc">, forceRefresh?: boolean) => Promise<string>;

type Attendee = { email?: string; self?: boolean; responseStatus?: string };
type CalEvent = {
  id: string;
  status?: string;
  organizer?: { self?: boolean };
  attendees?: Attendee[];
  /** Set on one meeting of a series; the series itself carries `recurrence`. */
  recurringEventId?: string;
  recurrence?: string[];
  originalStartTime?: { date?: string; dateTime?: string };
};
const FIELDS = "id,status,recurringEventId,recurrence,originalStartTime,organizer(self),attendees(email,self,responseStatus)";

/** Google's answer when the token lacks the calendar permission. */
function lacksPermission(err: GoogleApiError): boolean {
  return err.status === 403 && ["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "PERMISSION_DENIED"].includes(err.reason);
}

/**
 * One Calendar call with the account's token. A 401 is retried with a fresh token; so is a missing
 * permission once, because a token cached from before the person said yes doesn't carry it yet.
 */
async function call(account: Account, tokenFor: TokenFor, url: string, init: RequestInit, f: typeof fetch): Promise<Response | "needs_permission"> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await tokenFor(account, attempt > 0);
    const res = await fetchWithBackoff(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }, { fetch: f, retries: 2 });
    if (res.ok) return res;
    const err = await toGoogleError(res);
    const retry = res.status === 401 || lacksPermission(err);
    if (retry && attempt === 0) continue;
    if (lacksPermission(err)) return "needs_permission";
    if (err.status === 403 && err.reason === "accessNotConfigured") throw new HttpError(503, "calendar_not_enabled");
    throw new HttpError(502, "calendar_error");
  }
  return "needs_permission";
}

/**
 * The event the invite is about. Google returns every event with that UID: a series and the
 * meetings of it that were changed. An invite to one meeting (RECURRENCE-ID) must answer that
 * meeting only, never the series: it is the changed copy when there is one, else Google's instance
 * of the series at that start. Without a RECURRENCE-ID the invite is for the series or a one-off.
 */
async function findEvent(account: Account, uid: string, recurrenceId: string | null, tokenFor: TokenFor, f: typeof fetch): Promise<CalEvent | null | "needs_permission"> {
  const q = new URLSearchParams({ iCalUID: uid, maxResults: "100", fields: `items(${FIELDS})` });
  const res = await call(account, tokenFor, `${BASE}?${q}`, { method: "GET" }, f);
  if (res === "needs_permission") return res;
  const items = ((await res.json()) as { items?: CalEvent[] }).items ?? [];
  const series = items.find((e) => !e.recurringEventId);
  if (!recurrenceId) return series && series.status !== "cancelled" ? series : (items.find((e) => e.status !== "cancelled") ?? null);

  const isThat = (e: CalEvent) =>
    recurrenceId.length === 10
      ? e.originalStartTime?.date === recurrenceId
      : !!e.originalStartTime?.dateTime && Date.parse(e.originalStartTime.dateTime) === Date.parse(recurrenceId);
  const changed = items.find((e) => e.recurringEventId && isThat(e));
  if (changed) return changed.status === "cancelled" ? null : changed;
  if (!series || series.status === "cancelled") return null;
  // A one-off event sent with a RECURRENCE-ID: there is nothing else it could be.
  if (!series.recurrence?.length) return series;
  const one = await call(
    account,
    tokenFor,
    `${BASE}/${encodeURIComponent(series.id)}/instances?${new URLSearchParams({ originalStart: recurrenceId, maxResults: "1", fields: `items(${FIELDS})` })}`,
    { method: "GET" },
    f,
  );
  if (one === "needs_permission") return one;
  const meeting = ((await one.json()) as { items?: CalEvent[] }).items?.[0];
  return meeting && meeting.status !== "cancelled" ? meeting : null;
}

const me = (e: CalEvent) => e.attendees?.find((a) => a.self);

function statusOf(e: CalEvent | null | "needs_permission"): InviteStatus {
  if (e === "needs_permission") return { state: "needs_permission" };
  if (!e) return { state: "not_in_calendar" };
  const self = me(e);
  if (e.organizer?.self || !self) return { state: "not_invited" };
  const answer = ANSWERS.find((a) => a === self.responseStatus);
  return answer ? { state: "answered", answer } : { state: "open" };
}

function uidOrThrow(raw: unknown): string {
  const uid = typeof raw === "string" ? cleanUid(raw) : null;
  if (!uid) throw new HttpError(400, "invalid_uid");
  return uid;
}

function recurrenceOrThrow(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const id = cleanRecurrenceId(raw);
  if (!id) throw new HttpError(400, "invalid_recurrence_id");
  return id;
}

/** Where the person stands on this invite: answered (and how), open, or why they can't answer. */
export async function inviteStatus(account: Account, rawUid: unknown, tokenFor: TokenFor, f: typeof fetch = fetch, rawRecurrenceId?: unknown): Promise<InviteStatus> {
  return statusOf(await findEvent(account, uidOrThrow(rawUid), recurrenceOrThrow(rawRecurrenceId), tokenFor, f));
}

/** Sets the person's own answer on the event; Google emails the organizer (sendUpdates=all). */
export async function answerInvite(
  account: Account,
  rawUid: unknown,
  rawAnswer: unknown,
  tokenFor: TokenFor,
  f: typeof fetch = fetch,
  rawRecurrenceId?: unknown,
): Promise<InviteStatus> {
  const uid = uidOrThrow(rawUid);
  const recurrenceId = recurrenceOrThrow(rawRecurrenceId);
  const answer = ANSWERS.find((a) => a === rawAnswer);
  if (!answer) throw new HttpError(400, "invalid_answer");
  const event = await findEvent(account, uid, recurrenceId, tokenFor, f);
  const status = statusOf(event);
  if (status.state === "needs_permission") return status;
  if (status.state === "not_in_calendar") throw new HttpError(404, "not_in_calendar");
  if (status.state === "not_invited") throw new HttpError(409, "not_invited");
  const e = event as CalEvent;
  // attendeesOmitted: only the person's own answer is sent; the guest list itself is left alone.
  const res = await call(
    account,
    tokenFor,
    `${BASE}/${encodeURIComponent(e.id)}?sendUpdates=all&fields=id`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attendeesOmitted: true, attendees: [{ email: me(e)!.email, responseStatus: answer }] }),
    },
    f,
  );
  if (res === "needs_permission") return { state: "needs_permission" };
  return { state: "answered", answer };
}
