// D120: answering calendar invites from the app (Yes / Maybe / No), and the one answer kept while
// Google asks for calendar access, so the tap that started it still counts when the person returns.
import { api } from "@/lib/api";
import type { Answer, InviteStatus } from "@/server/calendar";

export type { Answer, InviteStatus };

export const ANSWER_LABEL: Record<Answer, string> = { accepted: "Yes", tentative: "Maybe", declined: "No" };

/** Which invite: the account it came to, its UID and, for one meeting of a series, which one. */
export type InviteRef = { accountId: string; uid: string; recurrenceId: string | null };
export type PendingAnswer = InviteRef & { answer: Answer; title: string };
const KEY = "evok:invite-answer";

/**
 * One status request per invite, shared: the same invite is on screen up to three times at once
 * (the card behind, the top card, the open email). After an answer it holds that answer; a failed
 * request is dropped so the next view asks again.
 */
const statuses = new Map<string, Promise<InviteStatus>>();
const keyOf = (r: InviteRef) => `${r.accountId}\n${r.uid}\n${r.recurrenceId ?? ""}`;

export function readStatus(ref: InviteRef): Promise<InviteStatus> {
  const key = keyOf(ref);
  let p = statuses.get(key);
  if (!p) {
    const q = new URLSearchParams({ accountId: ref.accountId, uid: ref.uid });
    if (ref.recurrenceId) q.set("recurrenceId", ref.recurrenceId);
    p = api<InviteStatus>(`/api/invite?${q}`);
    statuses.set(key, p);
    p.catch(() => statuses.get(key) === p && statuses.delete(key));
  }
  return p;
}

export async function sendAnswer(p: InviteRef & { answer: Answer }): Promise<InviteStatus> {
  const status = await api<InviteStatus>("/api/invite", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId: p.accountId, uid: p.uid, recurrenceId: p.recurrenceId, answer: p.answer }),
  });
  statuses.set(keyOf(p), Promise.resolve(status));
  return status;
}

/** Where Google asks this account for calendar access. */
export function calendarAccessUrl(accountId: string): string {
  return `/api/auth/google/start?${new URLSearchParams({ mode: "calendar", accountId })}`;
}

/** Keeps the answer for the trip to Google and back (the link above takes the person there). */
export function rememberAnswer(p: PendingAnswer): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode: the person taps their answer again when they're back */
  }
}

/** The answer kept before the trip to Google, once (it is removed as it is read). */
export function takePendingAnswer(): PendingAnswer | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<PendingAnswer>) : null;
    if (!v || typeof v.accountId !== "string" || typeof v.uid !== "string" || typeof v.title !== "string") return null;
    if (v.answer !== "accepted" && v.answer !== "tentative" && v.answer !== "declined") return null;
    const recurrenceId = typeof v.recurrenceId === "string" ? v.recurrenceId : null;
    return { accountId: v.accountId, uid: v.uid, recurrenceId, answer: v.answer, title: v.title.slice(0, 200) };
  } catch {
    return null;
  }
}
