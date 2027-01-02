import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import type { Account } from "@/db/schema";
import { answerInvite, inviteStatus } from "@/server/calendar";
import { buildAuthUrl, CALENDAR_EVENTS_SCOPE, hasCalendarScope } from "@/server/google/oauth";
import { parseIcs } from "@/server/invite";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const oauth = vi.hoisted(() => ({ exchangeCode: vi.fn(), verifyIdToken: vi.fn() }));
vi.mock("@/server/google/oauth", async (orig) => ({
  ...(await orig<typeof import("@/server/google/oauth")>()),
  exchangeCode: oauth.exchangeCode,
  verifyIdToken: oauth.verifyIdToken,
}));

const { GET: getInvite, POST: postInvite } = await import("@/app/api/invite/route");
const { GET: start } = await import("@/app/api/auth/google/start/route");
const { GET: callback } = await import("@/app/api/auth/google/callback/route");

const BASE = "http://localhost:3000";
const UID = "abc123@google.com";
const account = { id: "acc-1", refreshTokenEnc: "x" } as Account;

type Reply = { status: number; body: unknown };
/** A fake Google Calendar: records each call, answers from the queue (then 200 {}). */
function calendar(...replies: Reply[]) {
  const calls: { url: URL; method: string; body: unknown; auth: string }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host === "oauth2.googleapis.com") return Response.json({ access_token: "fresh", expires_in: 3600, scope: "" });
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, auth: (init?.headers as Record<string, string>).Authorization });
    const r = replies.shift() ?? { status: 200, body: {} };
    return Response.json(r.body, { status: r.status });
  }) as typeof fetch;
  return { f, calls };
}
const event = (me: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: { items: [{ id: "ev1", status: "confirmed", attendees: [{ email: "boss@example.com", responseStatus: "accepted" }, ...(me ? [{ email: "me@example.com", self: true, ...me }] : [])], ...extra }] },
});
const noScope = { status: 403, body: { error: { status: "PERMISSION_DENIED", errors: [{ reason: "insufficientPermissions" }] } } };
const tokens = () => {
  const seen: boolean[] = [];
  const tokenFor = async (_a: unknown, force?: boolean) => (seen.push(!!force), force ? "fresh" : "cached");
  return { tokenFor, seen };
};

describe("answering calendar invites (D120)", () => {
  it("reads where the person stands", async () => {
    const t = tokens();
    let c = calendar(event({ responseStatus: "tentative" }));
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "answered", answer: "tentative" });
    expect(c.calls[0].url.searchParams.get("iCalUID")).toBe(UID);
    expect(c.calls[0].url.pathname).toBe("/calendar/v3/calendars/primary/events");

    c = calendar(event({ responseStatus: "needsAction" }));
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "open" });
    c = calendar({ status: 200, body: { items: [] } });
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "not_in_calendar" });
    c = calendar(event(null));
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "not_invited" });
    c = calendar(event({ responseStatus: "accepted" }, { organizer: { self: true } }));
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "not_invited" });
  });

  it("asks for permission only after a fresh token also lacks it", async () => {
    const t = tokens();
    const c = calendar(noScope, noScope);
    expect(await inviteStatus(account, UID, t.tokenFor, c.f)).toEqual({ state: "needs_permission" });
    expect(t.seen).toEqual([false, true]);
    // A token cached from before the person said yes: the fresh one works.
    const t2 = tokens();
    const c2 = calendar(noScope, event({ responseStatus: "needsAction" }));
    expect(await inviteStatus(account, UID, t2.tokenFor, c2.f)).toEqual({ state: "open" });
    expect(c2.calls[1].auth).toBe("Bearer fresh");
  });

  it("sets only the person's own answer and tells the organizer", async () => {
    const c = calendar(event({ responseStatus: "needsAction" }), { status: 200, body: { id: "ev1" } });
    expect(await answerInvite(account, UID, "accepted", tokens().tokenFor, c.f)).toEqual({ state: "answered", answer: "accepted" });
    const patch = c.calls[1];
    expect(patch.method).toBe("PATCH");
    expect(patch.url.pathname).toBe("/calendar/v3/calendars/primary/events/ev1");
    expect(patch.url.searchParams.get("sendUpdates")).toBe("all");
    expect(patch.body).toEqual({ attendeesOmitted: true, attendees: [{ email: "me@example.com", responseStatus: "accepted" }] });
  });

  it("refuses bad input and says why it can't answer", async () => {
    const t = tokens().tokenFor;
    await expect(answerInvite(account, "bad uid", "accepted", t, calendar().f)).rejects.toMatchObject({ status: 400, code: "invalid_uid" });
    await expect(answerInvite(account, UID, "maybe", t, calendar().f)).rejects.toMatchObject({ status: 400, code: "invalid_answer" });
    await expect(answerInvite(account, UID, "declined", t, calendar({ status: 200, body: { items: [] } }).f)).rejects.toMatchObject({ status: 404, code: "not_in_calendar" });
    await expect(answerInvite(account, UID, "declined", t, calendar(event(null)).f)).rejects.toMatchObject({ status: 409, code: "not_invited" });
    const off = { status: 403, body: { error: { errors: [{ reason: "accessNotConfigured" }] } } };
    await expect(inviteStatus(account, UID, t, calendar(off).f)).rejects.toMatchObject({ status: 503, code: "calendar_not_enabled" });
    const c = calendar(noScope, noScope);
    expect(await answerInvite(account, UID, "declined", t, c.f)).toEqual({ state: "needs_permission" });
    expect(c.calls.every((x) => x.method === "GET")).toBe(true);
  });

  it("reads the invite's UID, and only a clean one", () => {
    const ics = (uid: string) => `BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:20270114T120000Z\r\nSUMMARY:Lunch\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    expect(parseIcs(ics(UID))?.uid).toBe(UID);
    expect(parseIcs(ics("has space"))?.uid).toBeNull();
    expect(parseIcs(ics("x".repeat(301)))?.uid).toBeNull();
  });

  it("asks Google for the calendar only when asked, for that account", () => {
    process.env.GOOGLE_CLIENT_ID = "client";
    const plain = new URL(buildAuthUrl(`${BASE}/cb`, "s"));
    expect(plain.searchParams.get("scope")).not.toContain("calendar");
    const cal = new URL(buildAuthUrl(`${BASE}/cb`, "s", { calendar: true, loginHint: "me@example.com" }));
    expect(cal.searchParams.get("scope")).toContain(CALENDAR_EVENTS_SCOPE);
    expect(cal.searchParams.get("scope")).toContain("gmail.modify");
    expect(cal.searchParams.get("include_granted_scopes")).toBe("true");
    expect(cal.searchParams.get("login_hint")).toBe("me@example.com");
    expect(hasCalendarScope(`openid ${CALENDAR_EVENTS_SCOPE}`)).toBe(true);
    expect(hasCalendarScope("openid")).toBe(false);
  });
});

async function req(path: string, userId: string | null, init: RequestInit & { cookies?: string[] } = {}) {
  const cookies = [...(init.cookies ?? [])];
  if (userId) cookies.push(`${SESSION_COOKIE}=${await createSessionToken(userId)}`);
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(cookies.length ? { cookie: cookies.join("; ") } : {}) };
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}

describe("/api/invite and the calendar permission (D120)", () => {
  beforeEach(async () => {
    db = await createTestDb();
    process.env.GOOGLE_CLIENT_ID = "client";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("needs a session and the user's own account", async () => {
    const { user, account: mine } = await createUser(db, "me@example.com");
    const { account: theirs } = await createUser(db, "other@example.com");
    expect((await getInvite(await req(`/api/invite?accountId=${mine.id}&uid=${UID}`, null))).status).toBe(401);
    expect((await getInvite(await req(`/api/invite?accountId=${theirs.id}&uid=${UID}`, user.id))).status).toBe(404);
    const body = JSON.stringify({ accountId: theirs.id, uid: UID, answer: "accepted" });
    expect((await postInvite(await req("/api/invite", user.id, { method: "POST", body }))).status).toBe(404);
  });

  it("answers through Google Calendar for the signed-in user", async () => {
    const { user, account: mine } = await createUser(db, "me@example.com");
    const c = calendar(event({ responseStatus: "needsAction" }), { status: 200, body: { id: "ev1" } });
    vi.stubGlobal("fetch", c.f);
    const res = await postInvite(await req("/api/invite", user.id, { method: "POST", body: JSON.stringify({ accountId: mine.id, uid: UID, answer: "declined" }) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "answered", answer: "declined" });
    expect(c.calls.map((x) => x.method)).toEqual(["GET", "PATCH"]);
    expect((await postInvite(await req("/api/invite", user.id, { method: "POST", body: "nope" }))).status).toBe(400);
  });

  it("start ?mode=calendar points Google at that account; the callback reports the result", async () => {
    const { user, account: mine } = await createUser(db, "me@example.com");
    const signedOut = await start(await req(`/api/auth/google/start?mode=calendar&accountId=${mine.id}`, null));
    expect(signedOut.headers.get("location")).toBe(`${BASE}/?auth_error=signed_out`);
    const res = await start(await req(`/api/auth/google/start?mode=calendar&accountId=${mine.id}`, user.id));
    const to = new URL(res.headers.get("location")!);
    expect(to.searchParams.get("login_hint")).toBe("me@example.com");
    expect(to.searchParams.get("scope")).toContain(CALENDAR_EVENTS_SCOPE);
    expect(res.headers.get("set-cookie")).toContain("evok_oauth_mode=calendar");

    vi.stubGlobal("fetch", (async () => Response.json({ historyId: "9", emailAddress: "me@example.com" })) as typeof fetch);
    oauth.verifyIdToken.mockResolvedValue({ sub: "sub-me@example.com", email: "me@example.com", name: "me" });
    const cookies = ["evok_oauth_state=s", "evok_oauth_mode=calendar"];
    const gmail = "openid email profile https://www.googleapis.com/auth/gmail.modify";
    oauth.exchangeCode.mockResolvedValue({ access_token: "a", expires_in: 3600, refresh_token: "r2", id_token: "id", scope: `${gmail} ${CALENDAR_EVENTS_SCOPE}` });
    let back = await callback(await req("/api/auth/google/callback?code=c&state=s", user.id, { cookies }));
    expect(back.headers.get("location")).toBe(`${BASE}/?calendar=connected`);
    expect(back.headers.get("set-cookie")).not.toMatch(new RegExp(`${SESSION_COOKIE}=[^;]`));
    // The person unticked the calendar on Google's screen.
    oauth.exchangeCode.mockResolvedValue({ access_token: "a", expires_in: 3600, refresh_token: "r3", id_token: "id", scope: gmail });
    back = await callback(await req("/api/auth/google/callback?code=c&state=s", user.id, { cookies }));
    expect(back.headers.get("location")).toBe(`${BASE}/?calendar=denied`);
  });
});


describe("invite status in the app (D120)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("asks once for an invite shown several times, and holds the answer after one", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return Response.json(init?.method === "POST" ? { state: "answered", answer: "accepted" } : { state: "open" });
    }) as typeof fetch);
    const { readStatus, sendAnswer } = await import("@/app/invite-answer");
    const [a, b, c] = await Promise.all([readStatus("acc", "u1"), readStatus("acc", "u1"), readStatus("acc", "u1")]);
    expect([a, b, c]).toEqual([{ state: "open" }, { state: "open" }, { state: "open" }]);
    expect(calls.filter((x) => x.startsWith("GET"))).toHaveLength(1);
    await sendAnswer({ accountId: "acc", uid: "u1", answer: "accepted" });
    expect(await readStatus("acc", "u1")).toEqual({ state: "answered", answer: "accepted" });
    expect(calls).toHaveLength(2);
  });
});
