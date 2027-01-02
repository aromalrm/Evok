import "server-only";
import type { Account } from "@/db/schema";
import { fetchWithBackoff, toGoogleError, type GoogleApiError } from "./google/fetch";
import { HttpError } from "./http";
import { cleanUid } from "./invite";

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
type CalEvent = { id: string; status?: string; organizer?: { self?: boolean }; attendees?: Attendee[] };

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

async function findEvent(account: Account, uid: string, tokenFor: TokenFor, f: typeof fetch): Promise<CalEvent | null | "needs_permission"> {
  const q = new URLSearchParams({
    iCalUID: uid,
    maxResults: "5",
    fields: "items(id,status,organizer(self),attendees(email,self,responseStatus))",
  });
  const res = await call(account, tokenFor, `${BASE}?${q}`, { method: "GET" }, f);
  if (res === "needs_permission") return res;
  const body = (await res.json()) as { items?: CalEvent[] };
  return (body.items ?? []).find((e) => e.status !== "cancelled") ?? null;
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

/** Where the person stands on this invite: answered (and how), open, or why they can't answer. */
export async function inviteStatus(account: Account, rawUid: unknown, tokenFor: TokenFor, f: typeof fetch = fetch): Promise<InviteStatus> {
  return statusOf(await findEvent(account, uidOrThrow(rawUid), tokenFor, f));
}

/** Sets the person's own answer on the event; Google emails the organizer (sendUpdates=all). */
export async function answerInvite(account: Account, rawUid: unknown, rawAnswer: unknown, tokenFor: TokenFor, f: typeof fetch = fetch): Promise<InviteStatus> {
  const uid = uidOrThrow(rawUid);
  const answer = ANSWERS.find((a) => a === rawAnswer);
  if (!answer) throw new HttpError(400, "invalid_answer");
  const event = await findEvent(account, uid, tokenFor, f);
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
