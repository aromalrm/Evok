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
  /**
   * D120: for an invite to one meeting of a series (RECURRENCE-ID), which one: "YYYY-MM-DD" for an
   * all-day meeting, else an ISO instant. Null for a one-off event or the whole series.
   */
  recurrenceId: string | null;
  /** D120: the Gmail account the invite came to, set by the server when it knows (mailbox.ts). */
  accountId?: string;
};

/** D120: a recurrence id Evok will pass on to Google: a date or an ISO instant, nothing else. */
export function cleanRecurrenceId(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(v) ? v : null;
}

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
  const zones = readZones(lines);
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
    const prop = splitProperty(line);
    if (prop && !fields.has(prop.name)) fields.set(prop.name, prop);
  }
  const start = fields.get("DTSTART");
  if (!start) return null;
  const s = parseDate(start.params, start.value, zones);
  if (!s) return null;
  const endField = fields.get("DTEND");
  const e = endField ? parseDate(endField.params, endField.value, zones) : null;
  const rid = fields.get("RECURRENCE-ID");
  const r = rid ? parseDate(rid.params, rid.value, zones) : null;
  const text = (k: string) => {
    const v = fields.get(k)?.value;
    if (!v) return null;
    const clean = unescape(v).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    return clean ? clean.slice(0, MAX_FIELD) : null;
  };
  const organizer = fields.get("ORGANIZER");
  const orgName = organizer ? paramOf(organizer.params, "CN")?.trim() : undefined;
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
    recurrenceId: r ? (r.allDay ? r.iso.slice(0, 10) : r.iso) : null,
  };
}

/**
 * NAME;PARAM=…;PARAM="…":VALUE. A quoted parameter may hold a colon (Outlook writes
 * TZID="(UTC+05:30) Chennai, Kolkata"), so the value starts at the first colon outside quotes.
 */
function splitProperty(line: string): { name: string; params: string; value: string } | null {
  const name = /^[A-Za-z-]+/.exec(line)?.[0];
  if (!name) return null;
  let quoted = false;
  for (let i = name.length; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) return { name: name.toUpperCase(), params: line.slice(name.length, i), value: line.slice(i + 1) };
    else if (i === name.length && c !== ";") return null;
  }
  return null;
}

/** A parameter's value from ";A=1;B=\"x:y\"", unquoted; undefined when absent. */
function paramOf(params: string, key: string): string | undefined {
  const re = new RegExp(`;${key}=(?:"([^"]*)"|([^;]*))`, "i");
  const m = re.exec(params);
  return m ? (m[1] ?? m[2]) : undefined;
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
}

/** DATE (all day), UTC date-times (…Z), zoned date-times (TZID=…) and floating ones (read as UTC). */
function parseDate(params: string, value: string, zones: Map<string, Zone> = new Map()): { iso: string; allDay: boolean } | null {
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
  const tz = paramOf(params, "TZID")?.trim();
  let ms = wall;
  if (!dt[7] && tz) {
    const iana = WINDOWS_ZONES[tz] ?? tz;
    const own = zones.get(tz);
    // A zone the runtime knows is exact; else the invite's own definition (Outlook's "Customized
    // Time Zone" and named offsets like "(UTC+05:30) Chennai") gives the offset at that wall time.
    if (knownZone(iana)) ms = wall - offsetMs(iana, wall - offsetMs(iana, wall));
    else if (own) ms = wall - zoneOffsetAt(own, wall);
  }
  return Number.isNaN(ms) ? null : { iso: new Date(ms).toISOString(), allDay: false };
}

/** One rule of a VTIMEZONE (STANDARD or DAYLIGHT): the offset it sets and when it starts each year. */
type ZoneRule = { offset: number; month: number; nth: number | null; weekday: number | null; day: number; time: number };
type Zone = { standard: ZoneRule | null; daylight: ZoneRule | null };

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** The VTIMEZONE blocks of the calendar, by TZID. */
function readZones(lines: string[]): Map<string, Zone> {
  const zones = new Map<string, Zone>();
  let tzid: string | null = null;
  let zone: Zone | null = null;
  let kind: "standard" | "daylight" | null = null;
  let rule: Partial<ZoneRule> & { rrule?: string; dtstart?: string } = {};
  for (const raw of lines) {
    const line = raw.trim();
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VTIMEZONE") {
      zone = { standard: null, daylight: null };
      tzid = null;
    } else if (upper === "END:VTIMEZONE") {
      if (zone && tzid && (zone.standard || zone.daylight)) zones.set(tzid, zone);
      zone = null;
    } else if (!zone) continue;
    else if (upper === "BEGIN:STANDARD" || upper === "BEGIN:DAYLIGHT") {
      kind = upper === "BEGIN:STANDARD" ? "standard" : "daylight";
      rule = {};
    } else if ((upper === "END:STANDARD" || upper === "END:DAYLIGHT") && kind) {
      const r = toRule(rule);
      if (r) zone[kind] = r;
      kind = null;
    } else {
      const p = splitProperty(line);
      if (!p) continue;
      if (!kind && p.name === "TZID") tzid = p.value.trim();
      if (kind && p.name === "TZOFFSETTO") rule.offset = parseOffset(p.value) ?? undefined;
      if (kind && p.name === "DTSTART") rule.dtstart = p.value.trim();
      if (kind && p.name === "RRULE") rule.rrule = p.value.trim().toUpperCase();
    }
  }
  return zones;
}

function parseOffset(v: string): number | null {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const ms = ((+m[2] * 60 + +m[3]) * 60 + +(m[4] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

function toRule(r: Partial<ZoneRule> & { rrule?: string; dtstart?: string }): ZoneRule | null {
  if (r.offset === undefined) return null;
  const start = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(r.dtstart ?? "");
  const month = Number(/BYMONTH=(\d{1,2})/.exec(r.rrule ?? "")?.[1] ?? start?.[2] ?? 1);
  const byday = /BYDAY=([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)/.exec(r.rrule ?? "");
  return {
    offset: r.offset,
    month,
    nth: byday ? Number(byday[1] ?? 1) : null,
    weekday: byday ? WEEKDAYS.indexOf(byday[2]) : null,
    day: Number(start?.[3] ?? 1),
    time: start ? ((+start[4] * 60 + +start[5]) * 60 + +start[6]) * 1000 : 0,
  };
}

/** When a rule takes effect in a year, as a wall-clock time (ms since epoch, read as UTC). */
function ruleStart(r: ZoneRule, year: number): number {
  let day = r.day;
  if (r.nth !== null && r.weekday !== null) {
    if (r.nth > 0) {
      const first = new Date(Date.UTC(year, r.month - 1, 1)).getUTCDay();
      day = 1 + ((r.weekday - first + 7) % 7) + (r.nth - 1) * 7;
    } else {
      const lastDate = new Date(Date.UTC(year, r.month, 0));
      const back = (lastDate.getUTCDay() - r.weekday + 7) % 7;
      day = lastDate.getUTCDate() - back + (r.nth + 1) * 7;
    }
  }
  return Date.UTC(year, r.month - 1, day) + r.time;
}

/** The zone's offset at a wall-clock time, from its own STANDARD and DAYLIGHT rules. */
function zoneOffsetAt(z: Zone, wall: number): number {
  if (!z.daylight || !z.standard) return (z.standard ?? z.daylight)!.offset;
  const year = new Date(wall).getUTCFullYear();
  const dst = ruleStart(z.daylight, year);
  const std = ruleStart(z.standard, year);
  // Northern zones: daylight time sits inside the year; southern ones: it spans the new year.
  const inDst = dst < std ? wall >= dst && wall < std : wall >= dst || wall < std;
  return inDst ? z.daylight.offset : z.standard.offset;
}

function knownZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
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
