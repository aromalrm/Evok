import type { GmailPart } from "./google/gmail";

/**
 * D115: a calendar invite inside an email (the text/calendar part Google Calendar, Outlook and
 * Apple send), reduced to what the invite card shows. Display only: nothing is added to any
 * calendar. D120: `uid` lets the person answer Yes / Maybe / No through Google Calendar
 * (src/server/calendar.ts); `accountId` says which of their Gmail accounts it came to.
 */
export type Invite = {
  title: string;
  /** ISO instant; for an all-day event, midnight UTC of the day. */
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  organizer: string | null;
  /** REQUEST (an invite or update) or CANCEL. */
  method: "REQUEST" | "CANCEL";
  /** D120: the event's iCalendar UID, how Google Calendar finds it; null when missing or odd. */
  uid: string | null;
  /** D120: the Gmail account the invite came to, set by the server when it knows (mailbox.ts). */
  accountId?: string;
};

/** D120: a UID Evok will pass on: printable, no spaces around, at most 300 characters. */
export function cleanUid(v: string | undefined): string | null {
  const uid = v?.trim();
  return uid && uid.length <= 300 && /^[\x21-\x7e]+$/.test(uid) ? uid : null;
}

const MAX_ICS_CHARS = 100_000;
const MAX_FIELD = 200;

/** Finds the first inline text/calendar part and parses its first event. */
export function inviteOf(root: GmailPart | undefined): Invite | null {
  let found: string | null = null;
  const walk = (part: GmailPart) => {
    if (found !== null) return;
    if (part.mimeType?.toLowerCase() === "text/calendar" && part.body?.data) {
      found = Buffer.from(part.body.data, "base64url").toString("utf8");
      return;
    }
    part.parts?.forEach(walk);
  };
  if (root) walk(root);
  return found === null ? null : parseIcs(found);
}

/** Parses the first VEVENT of an iCalendar text. Returns null for anything it can't read. */
export function parseIcs(ics: string): Invite | null {
  if (ics.length > MAX_ICS_CHARS) ics = ics.slice(0, MAX_ICS_CHARS);
  // Unfold: a line starting with a space or tab continues the one before (RFC 5545 3.1).
  const lines = ics.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const method = lines.find((l) => /^METHOD:/i.test(l))?.slice(7).trim().toUpperCase();
  const begin = lines.findIndex((l) => l.trim().toUpperCase() === "BEGIN:VEVENT");
  if (begin < 0) return null;
  const fields = new Map<string, { params: string; value: string }>();
  let nested = 0;
  for (const line of lines.slice(begin + 1)) {
    const upper = line.trim().toUpperCase();
    if (upper === "END:VEVENT" && nested === 0) break;
    // Lines inside a block nested in the event (a VALARM reminder) describe that block, not the event.
    if (upper.startsWith("BEGIN:")) nested++;
    if (upper.startsWith("END:")) nested = Math.max(0, nested - 1);
    if (nested > 0 || upper.startsWith("END:")) continue;
    const m = /^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].toUpperCase();
    if (!fields.has(name)) fields.set(name, { params: m[2], value: m[3] });
  }
  const start = fields.get("DTSTART");
  if (!start) return null;
  const s = parseDate(start.params, start.value);
  if (!s) return null;
  const endField = fields.get("DTEND");
  const e = endField ? parseDate(endField.params, endField.value) : null;
  const text = (k: string) => {
    const v = fields.get(k)?.value;
    if (!v) return null;
    const clean = unescape(v).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    return clean ? clean.slice(0, MAX_FIELD) : null;
  };
  const organizer = fields.get("ORGANIZER");
  const orgName = organizer ? /CN=("?)([^";:]+)\1/i.exec(organizer.params)?.[2]?.trim() : undefined;
  const orgMail = organizer?.value.replace(/^mailto:/i, "").trim();
  const status = fields.get("STATUS")?.value.trim().toUpperCase();
  return {
    title: text("SUMMARY") ?? "Invitation",
    start: s.iso,
    end: e?.iso ?? null,
    allDay: s.allDay,
    location: text("LOCATION"),
    organizer: (orgName || orgMail || "").slice(0, MAX_FIELD) || null,
    method: method === "CANCEL" || status === "CANCELLED" ? "CANCEL" : "REQUEST",
    uid: cleanUid(fields.get("UID")?.value),
  };
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
}

/** DATE (all day), UTC date-times (…Z), zoned date-times (TZID=…) and floating ones (read as UTC). */
function parseDate(params: string, value: string): { iso: string; allDay: boolean } | null {
  const v = value.trim();
  const day = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (day) {
    const d = new Date(Date.UTC(+day[1], +day[2] - 1, +day[3]));
    return Number.isNaN(d.getTime()) ? null : { iso: d.toISOString(), allDay: true };
  }
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!dt) return null;
  const [y, mo, d, h, mi, se] = dt.slice(1, 7).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, se);
  if (Number.isNaN(wall)) return null;
  const tz = /TZID=("?)([^";:]+)\1/i.exec(params)?.[2];
  const zone = tz ? (WINDOWS_ZONES[tz] ?? tz) : null;
  // Two passes, so a time near a daylight-saving change lands on the right side of it.
  const ms = dt[7] || !zone ? wall : wall - offsetMs(zone, wall - offsetMs(zone, wall));
  return Number.isNaN(ms) ? null : { iso: new Date(ms).toISOString(), allDay: false };
}

/** Outlook names zones the Windows way; the common ones, mapped to IANA names. */
const WINDOWS_ZONES: Record<string, string> = {
  "Pacific Standard Time": "America/Los_Angeles",
  "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago",
  "Eastern Standard Time": "America/New_York",
  "GMT Standard Time": "Europe/London",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "India Standard Time": "Asia/Kolkata",
  "Arabian Standard Time": "Asia/Dubai",
  "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney",
  UTC: "UTC",
};

/** The zone's UTC offset at about that moment, or 0 for a zone name the runtime doesn't know. */
function offsetMs(tz: string, at: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return asUtc - at;
  } catch {
    return 0;
  }
}
