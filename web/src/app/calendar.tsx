"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePreview } from "@/lib/preview-flag";
import {
  buildCalendar,
  dayKey,
  monthGrid,
  openInMonth,
  type CalendarEntry,
} from "@/lib/calendar";
import type { FeedItem, TaskItem } from "@/lib/feed-types";
import { SenderAvatar } from "./sender-avatar";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * D89: the To-do calendar. A desk-calendar card: each day with something due shows the sender's
 * logo; tapping it folds the month to that week and opens the day above it.
 */
export function TodoCalendar({
  tasks,
  later,
  inbox,
  onToggleTask,
  onOpenTask,
  onOpen,
}: {
  tasks: TaskItem[];
  later: FeedItem[];
  inbox: FeedItem[];
  onToggleTask: (t: TaskItem) => void;
  onOpenTask: (t: TaskItem) => void;
  onOpen: (i: FeedItem) => void;
}) {
  const [now] = useState(() => new Date());
  const today = dayKey(now);
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [picked, setPicked] = useState<string | null>(null);
  // D101 (preview, ?todo=next): on phones the calendar starts as one week, so the list shows
  // straight away; a tap opens the whole month. PC always shows the month.
  const next = usePreview("todo");
  const [wholeMonth, setWholeMonth] = useState(false);
  const cal = useMemo(
    () => buildCalendar(tasks, later, inbox),
    [tasks, later, inbox],
  );
  const weeks = useMemo(() => monthGrid(view.y, view.m), [view]);
  const open = openInMonth(cal, view.y, view.m);
  const monthName = new Date(view.y, view.m, 1).toLocaleDateString(undefined, {
    month: "long",
  });
  const pickedWeek = picked
    ? weeks.findIndex((w) => w.some((d) => d.key === picked))
    : -1;
  const pickedCol =
    pickedWeek >= 0 ? weeks[pickedWeek].findIndex((d) => d.key === picked) : -1;
  const entries = picked ? (cal.get(picked) ?? []) : [];
  // The week shown on its own: this week in the current month, else the month's first week.
  const focusWeek = Math.max(0, weeks.findIndex((w) => w.some((d) => d.key === today)));
  const weekOnly = next && !wholeMonth && !picked;

  const cardRef = useRef<HTMLDivElement>(null);
  // On a phone the opened day can sit under the tab bar: bring the folded card into view.
  useEffect(() => {
    if (!picked) return;
    const t = window.setTimeout(
      () =>
        cardRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        }),
      320,
    );
    return () => window.clearTimeout(t);
  }, [picked]);

  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPicked(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked]);

  const move = (by: number) => {
    setPicked(null);
    setView(({ y, m }) => ({
      y: m + by < 0 ? y - 1 : m + by > 11 ? y + 1 : y,
      m: (m + by + 12) % 12,
    }));
  };
  const counts = { tasks: 0, emails: 0 };
  const prefix = `${view.y}-${String(view.m + 1).padStart(2, "0")}-`;
  for (const [day, list] of cal)
    if (day.startsWith(prefix))
      for (const e of list)
        if (!e.done) counts[e.kind === "task" ? "tasks" : "emails"]++;

  return (
    <section aria-label="Calendar" className="mb-9">
      <div className={`text-center ${next ? "mb-4 sm:mb-6" : "mb-6"}`}>
        <p className="text-[2.9rem] font-bold leading-none tracking-[-0.04em] tabular-nums">
          {open}
          <span className="ml-1 text-[1.6rem] font-semibold tracking-[-0.02em] text-zinc-400">
            {" "}
            due
          </span>
        </p>
        <p className="mt-2 text-[13px] text-zinc-500 dark:text-zinc-400">
          {open === 0
            ? `Nothing due in ${monthName}`
            : [
                counts.tasks &&
                  `${counts.tasks} ${counts.tasks === 1 ? "task" : "tasks"}`,
                counts.emails &&
                  `${counts.emails} ${counts.emails === 1 ? "email" : "emails"}`,
              ]
                .filter(Boolean)
                .join(" · ") + ` in ${monthName}`}
        </p>
      </div>

      <div ref={cardRef} className="relative mx-auto max-w-md scroll-mb-28">
        {/* The pages underneath and the spiral binding: a desk calendar. */}
        <div
          aria-hidden
          className="absolute inset-x-3 -bottom-2 h-6 rounded-b-[1.6rem] bg-white/70 shadow-sm ring-1 ring-zinc-200/70 dark:bg-zinc-900/70 dark:ring-zinc-800"
        />
        <div
          aria-hidden
          className="absolute inset-x-1.5 -bottom-1 h-6 rounded-b-[1.6rem] bg-white/90 ring-1 ring-zinc-200/70 dark:bg-zinc-900 dark:ring-zinc-800"
        />
        <div
          aria-hidden
          className="absolute inset-x-6 -top-3 z-10 flex justify-between"
        >
          {Array.from({ length: 11 }, (_, i) => (
            <span
              key={i}
              className="h-6 w-[5px] rounded-full bg-gradient-to-b from-zinc-300 via-zinc-100 to-zinc-400 shadow-[0_1px_1px_rgb(0_0_0/0.15)] dark:from-zinc-600 dark:via-zinc-400 dark:to-zinc-700"
            />
          ))}
        </div>

        <div className="relative rounded-[1.6rem] bg-white px-3 pb-3 pt-6 shadow-card ring-1 ring-zinc-200/80 dark:bg-zinc-950 dark:ring-zinc-800">
          <div className="mb-3 flex items-center justify-between px-2">
            <h2 className="text-[17px] font-bold tracking-[-0.02em]">
              {monthName}{" "}
              <span className="font-medium text-zinc-400">{view.y}</span>
            </h2>
            <div className="flex gap-1">
              {[-1, 1].map((by) => (
                <button
                  key={by}
                  onClick={() => move(by)}
                  aria-label={by < 0 ? "Previous month" : "Next month"}
                  className="grid h-8 w-8 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-ink dark:hover:bg-zinc-900 dark:hover:text-white"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d={by < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
                  </svg>
                </button>
              ))}
            </div>
          </div>

          <div key={`${view.y}-${view.m}`} className="origin-top animate-page">
            <div
              className={`grid grid-cols-7 overflow-hidden transition-all duration-300 ${picked ? "max-h-0 opacity-0" : "max-h-8 opacity-100"}`}
            >
              {WEEKDAYS.map((d) => (
                <span
                  key={d}
                  className="pb-1.5 text-center text-[11px] font-medium text-zinc-400"
                >
                  {d}
                </span>
              ))}
            </div>
            {weeks.map((week, w) => {
              const shown = !picked || w === pickedWeek;
              return (
                <div
                  key={week[0].key}
                  className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${shown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"} ${weekOnly && w !== focusWeek ? "max-sm:hidden" : ""}`}
                >
                  <div
                    className={`min-h-0 ${w === pickedWeek ? "" : "overflow-hidden"}`}
                  >
                    {w === pickedWeek && (
                      <DayCard
                        day={picked!}
                        col={pickedCol}
                        entries={entries}
                        onClose={() => setPicked(null)}
                        onToggleTask={onToggleTask}
                        onOpenTask={onOpenTask}
                        onOpen={onOpen}
                      />
                    )}
                    <div inert={!shown} className="grid grid-cols-7">
                      {week.map((d) => (
                        <Day
                          key={d.key}
                          date={d.date}
                          inMonth={d.inMonth}
                          today={d.key === today}
                          picked={d.key === picked}
                          entries={cal.get(d.key) ?? []}
                          onPick={() =>
                            setPicked((p) => (p === d.key ? null : d.key))
                          }
                        />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {next && !picked && (
            <button
              onClick={() => setWholeMonth((m) => !m)}
              aria-expanded={wholeMonth}
              className="mx-auto mt-1 flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold text-zinc-500 hover:bg-zinc-100 hover:text-ink sm:hidden dark:hover:bg-zinc-900 dark:hover:text-white"
            >
              {wholeMonth ? "Show one week" : "Show whole month"}
              <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${wholeMonth ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Day({
  date,
  inMonth,
  today,
  picked,
  entries,
  onPick,
}: {
  date: number;
  inMonth: boolean;
  today: boolean;
  picked: boolean;
  entries: CalendarEntry[];
  onPick: () => void;
}) {
  const open = entries.filter((e) => !e.done);
  const first = open[0] ?? entries[0];
  const label = `${date}${entries.length ? `, ${open.length} due` : ""}`;
  return (
    <button
      onClick={onPick}
      aria-label={label}
      aria-pressed={picked}
      className={`group grid h-12 place-items-center ${inMonth ? "" : "opacity-35"}`}
    >
      {first ? (
        <span
          className={`relative transition-transform duration-200 group-active:scale-90 ${picked ? "scale-110" : "group-hover:-translate-y-0.5"}`}
        >
          {open.length > 1 && (
            <span
              aria-hidden
              className="absolute -right-1 -top-1 h-9 w-9 rotate-6 rounded-[11px] bg-zinc-200 ring-2 ring-white dark:bg-zinc-800 dark:ring-zinc-950"
            />
          )}
          <SenderAvatar
            name={first.sender.name}
            email={first.sender.email}
            className={`h-9 w-9 rounded-[11px]! text-[13px] font-extrabold shadow-sm ring-2 ${picked ? "ring-ink dark:ring-white" : "ring-white dark:ring-zinc-950"} ${first.done ? "bg-zinc-100 text-zinc-400 dark:bg-zinc-900" : "bg-cherry-soft text-cherry-deep dark:bg-cherry/25 dark:text-[#ff4d6d]"}`}
            logoClassName="bg-white"
          />
          <span
            aria-hidden
            className={`absolute -bottom-1.5 -right-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold tabular-nums ring-2 ring-white dark:ring-zinc-950 ${today ? "bg-cherry text-white" : "bg-ink text-white dark:bg-white dark:text-ink"}`}
          >
            {date}
          </span>
        </span>
      ) : (
        <span
          className={`grid h-9 w-9 place-items-center rounded-full text-[14px] font-medium tabular-nums transition ${
            picked
              ? "bg-ink text-white dark:bg-white dark:text-ink"
              : today
                ? "bg-cherry font-bold text-white"
                : "text-zinc-700 group-hover:bg-zinc-100 dark:text-zinc-300 dark:group-hover:bg-zinc-900"
          }`}
        >
          {date}
        </span>
      )}
    </button>
  );
}

function DayCard({
  day,
  col,
  entries,
  onClose,
  onToggleTask,
  onOpenTask,
  onOpen,
}: {
  day: string;
  col: number;
  entries: CalendarEntry[];
  onClose: () => void;
  onToggleTask: (t: TaskItem) => void;
  onOpenTask: (t: TaskItem) => void;
  onOpen: (i: FeedItem) => void;
}) {
  const [y, m, d] = day.split("-").map(Number);
  const title = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const open = entries.filter((e) => !e.done).length;
  return (
    <div className="relative mb-3 animate-rise rounded-[1.25rem] bg-white shadow-float ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:ring-zinc-800">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
        <h3 className="text-[15px] font-bold tracking-[-0.01em]">{title}</h3>
        <span className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-zinc-500 tabular-nums">
            {entries.length === 0 ? "Free" : `${open} due`}
          </span>
          <button
            onClick={onClose}
            aria-label="Close day"
            className="grid h-7 w-7 place-items-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-ink dark:hover:bg-zinc-800 dark:hover:text-white"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </span>
      </div>
      {entries.length === 0 ? (
        <p className="px-4 py-4 text-[14px] text-zinc-500 dark:text-zinc-400">
          Nothing due this day.
        </p>
      ) : (
        <ul className="max-h-72 overflow-y-auto py-1">
          {entries.map((e) => (
            <li key={e.key} className="flex items-center gap-3 px-4 py-2.5">
              <SenderAvatar
                name={e.sender.name}
                email={e.sender.email}
                className="h-10 w-10 rounded-[12px]! bg-zinc-100 text-[14px] font-extrabold text-ink dark:bg-zinc-800 dark:text-white"
                logoClassName="bg-white ring-1 ring-zinc-200 dark:ring-zinc-700"
              />
              <button
                onClick={() =>
                  e.task ? onOpenTask(e.task) : e.item && onOpen(e.item)
                }
                className="min-w-0 flex-1 text-left"
              >
                <span
                  className={`block truncate text-[14.5px] font-semibold tracking-[-0.01em] ${e.done ? "text-zinc-400 line-through" : ""}`}
                >
                  {e.title}
                </span>
                <span className="block truncate text-[12.5px] text-zinc-500 dark:text-zinc-400">
                  {e.sender.name}
                </span>
              </button>
              {e.task ? (
                <button
                  onClick={() => onToggleTask(e.task!)}
                  aria-label={e.done ? "Mark not done" : "Mark done"}
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 transition ${e.done ? "border-cherry bg-cherry text-white" : "border-zinc-300 text-transparent hover:border-cherry dark:border-zinc-600"}`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-3.5 w-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </button>
              ) : (
                <span className="shrink-0 text-[12px] font-medium text-zinc-400">
                  {e.note}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* The tail, pointing at the day. */}
      <span
        aria-hidden
        className="absolute -bottom-2 h-4 w-4 rotate-45 bg-white ring-1 ring-zinc-200/80 [clip-path:polygon(100%_0,100%_100%,0_100%)] dark:bg-zinc-900 dark:ring-zinc-800"
        style={{ left: `calc(${((col + 0.5) / 7) * 100}% - 8px)` }}
      />
    </div>
  );
}
