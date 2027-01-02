import { describe, expect, it } from "vitest";
import { inviteOf, parseIcs } from "@/server/invite";
import { googleCalendarLink } from "@/app/email-view";

const ics = (event: string, method = "REQUEST") =>
  ["BEGIN:VCALENDAR", `METHOD:${method}`, "BEGIN:VEVENT", ...event.trim().split("\n").map((l) => l.trim()), "END:VEVENT", "END:VCALENDAR"].join("\r\n");

describe("calendar invites (D115)", () => {
  it("reads a UTC invite with a folded title, place and organizer", () => {
    const inv = parseIcs(
      ics(`SUMMARY:Quarterly review with the
 finance team
DTSTART:20270114T150000Z
DTEND:20270114T160000Z
LOCATION:Room 4\\, second floor
ORGANIZER;CN="Priya N":mailto:priya@example.com`).replace("the\r\nfinance", "th\r\n e finance"),
    );
    expect(inv).toEqual({
      title: "Quarterly review with the finance team",
      start: "2027-01-14T15:00:00.000Z",
      end: "2027-01-14T16:00:00.000Z",
      allDay: false,
      location: "Room 4, second floor",
      organizer: "Priya N",
      method: "REQUEST",
      uid: null, recurrenceId: null,
    });
  });

  it("converts zoned times, including Outlook's Windows zone names", () => {
    const ny = parseIcs(ics("SUMMARY:Call\nDTSTART;TZID=America/New_York:20270714T090000\nDTEND;TZID=America/New_York:20270714T093000"));
    expect(ny?.start).toBe("2027-07-14T13:00:00.000Z"); // summer time, UTC-4
    const india = parseIcs(ics("SUMMARY:Sync\nDTSTART;TZID=India Standard Time:20270114T100000"));
    expect(india?.start).toBe("2027-01-14T04:30:00.000Z");
  });

  it("reads all-day events and cancellations", () => {
    const day = parseIcs(ics("SUMMARY:Offsite\nDTSTART;VALUE=DATE:20270201\nDTEND;VALUE=DATE:20270202"));
    expect(day).toMatchObject({ allDay: true, start: "2027-02-01T00:00:00.000Z" });
    expect(parseIcs(ics("SUMMARY:Call\nDTSTART:20270114T150000Z", "CANCEL"))?.method).toBe("CANCEL");
    expect(parseIcs(ics("SUMMARY:Call\nSTATUS:CANCELLED\nDTSTART:20270114T150000Z"))?.method).toBe("CANCEL");
  });

  it("returns nothing for text it can't read, and cleans control characters", () => {
    expect(parseIcs("hello")).toBeNull();
    expect(parseIcs(ics("SUMMARY:No start"))).toBeNull();
    expect(parseIcs(ics("SUMMARY:Bad\nDTSTART:tomorrow"))).toBeNull();
    expect(parseIcs(ics("SUMMARY:A\u0007B\nDTSTART:20270114T150000Z"))?.title).toBe("A B");
    expect(parseIcs(ics(`SUMMARY:${"x".repeat(500)}\nDTSTART:20270114T150000Z`))?.title).toHaveLength(200);
  });

  it("ignores a reminder block nested inside the event", () => {
    const inv = parseIcs(ics("BEGIN:VALARM\nSUMMARY:Reminder\nTRIGGER:-PT10M\nEND:VALARM\nSUMMARY:Board meeting\nDTSTART:20270114T150000Z"));
    expect(inv?.title).toBe("Board meeting");
  });

  it("finds the calendar part inside an email", () => {
    const data = Buffer.from(ics("SUMMARY:Lunch\nDTSTART:20270114T120000Z")).toString("base64url");
    const payload = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: "aGk" } }, { mimeType: "text/calendar", body: { data } }] };
    expect(inviteOf(payload as never)?.title).toBe("Lunch");
    expect(inviteOf({ mimeType: "text/plain", body: { data: "aGk" } } as never)).toBeNull();
  });

  it("builds a Google Calendar link with the details filled in", () => {
    const url = new URL(googleCalendarLink({ title: "Lunch & plans", start: "2027-01-14T12:00:00.000Z", end: null, allDay: false, location: "Cafe", organizer: null, method: "REQUEST", uid: null, recurrenceId: null }));
    expect(url.hostname).toBe("calendar.google.com");
    expect(url.searchParams.get("text")).toBe("Lunch & plans");
    expect(url.searchParams.get("dates")).toBe("20270114T120000Z/20270114T130000Z");
    expect(url.searchParams.get("location")).toBe("Cafe");
    const day = new URL(googleCalendarLink({ title: "Off", start: "2027-02-01T00:00:00.000Z", end: null, allDay: true, location: null, organizer: null, method: "REQUEST", uid: null, recurrenceId: null }));
    expect(day.searchParams.get("dates")).toBe("20270201/20270202");
  });
});
