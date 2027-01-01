import { describe, expect, it } from "vitest";
import { dueText, isShortEmail } from "@/app/triage";

const now = new Date(2027, 0, 1, 9, 0);

describe("due dates in words (D119)", () => {
  it("counts from today", () => {
    expect(dueText("2027-01-01", now)).toBe("Due today");
    expect(dueText("2027-01-02", now)).toBe("Due tomorrow");
    expect(dueText("2026-12-31", now)).toMatch(/^Overdue · /);
    expect(dueText("2027-01-05", now)).toMatch(/^Due (?!today|tomorrow)/);
  });
});

describe("short emails (D119)", () => {
  it("one short message is short; a long one or a thread is not", () => {
    expect(isShortEmail([{ text: "Invoice due Friday.", html: null }])).toBe(true);
    expect(isShortEmail([{ text: null, html: "<style>p{color:red}</style><p>Hi</p>" }])).toBe(true);
    expect(isShortEmail([{ text: "x".repeat(700), html: null }])).toBe(false);
    expect(isShortEmail([{ text: "a", html: null }, { text: "b", html: null }])).toBe(false);
  });
});
