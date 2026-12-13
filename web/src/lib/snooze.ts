export type SnoozeOption = { id: string; label: string; at: Date };

function at(base: Date, dayOffset: number, hour: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** Snooze presets in the user's local time. */
export function snoozeOptions(now: Date): SnoozeOption[] {
  const options: SnoozeOption[] = [];
  const hour = now.getHours();
  if (hour < 18) {
    const later = new Date(now.getTime() + 3 * 3_600_000);
    later.setMinutes(0, 0, 0);
    options.push({ id: "later_today", label: "Later today", at: later });
  }
  if (hour < 17) options.push({ id: "this_evening", label: "This evening", at: at(now, 0, 18) });
  options.push({ id: "tomorrow", label: "Tomorrow morning", at: at(now, 1, 8) });
  const day = now.getDay(); // 0 Sun … 6 Sat
  if (day >= 1 && day <= 4) options.push({ id: "weekend", label: "This weekend", at: at(now, 6 - day, 9) });
  const toMonday = ((8 - day) % 7) || 7;
  options.push({ id: "next_week", label: "Next week", at: at(now, toMonday, 8) });
  // Drop options that land on the same moment as an earlier one (e.g. "Next week" on a Sunday).
  return options.filter((o, i) => options.findIndex((p) => p.at.getTime() === o.at.getTime()) === i);
}

export function formatSnooze(date: Date, now = new Date()): string {
  const sameDay = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `today ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
  return `${date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}
