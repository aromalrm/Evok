"use client";

import type { FeedItem, TaskItem } from "@/lib/feed-types";
import { shortDate, type TimelineSection, type TimelineSectionId } from "@/lib/todo-timeline";

/**
 * D111: To-do as one timeline. AI tasks (D86) and To-do emails sit together, grouped by day, in
 * one row style: a tick circle for a task, a mail mark for an email. Ticking a task only marks the
 * task done; ticked tasks fade and can be ticked back for a day.
 */
export function TodoTimeline({
  sections,
  onToggle,
  onOpenTask,
  onOpen,
  onMoveToInbox,
}: {
  sections: TimelineSection[];
  onToggle: (t: TaskItem) => void;
  onOpenTask: (t: TaskItem) => void;
  onOpen: (i: FeedItem) => void;
  onMoveToInbox: (i: FeedItem) => void;
}) {
  return (
    <div className="space-y-6">
      {sections.map((s) => {
        const open = s.rows.filter((r) => !r.done).length;
        const hot = s.id === "overdue" || s.id === "today";
        return (
          <section key={s.id} id={`todo-${s.id}`} aria-labelledby={`todo-h-${s.id}`} className="scroll-mt-24">
            <div className="mb-2 flex items-center gap-2 px-1">
              <h2 id={`todo-h-${s.id}`} className={`text-[0.8125rem] font-semibold ${s.id === "overdue" ? "text-cherry-deep dark:text-[#ff4d6d]" : "text-zinc-700 dark:text-zinc-200"}`}>
                {s.title}
              </h2>
              {open > 0 && <span className="text-[0.8125rem] text-zinc-400 tabular-nums">{open}</span>}
            </div>
            <ul className={`overflow-hidden rounded-[1.4rem] border bg-white/90 backdrop-blur-sm dark:bg-zinc-950/70 ${s.id === "overdue" ? "border-cherry/30 dark:border-cherry/30" : "border-zinc-200/80 dark:border-zinc-800/80"}`}>
              {s.rows.map((r) =>
                r.kind === "task" ? (
                  <TaskRow key={r.key} task={r.task} overdue={s.id === "overdue"} hot={hot} onToggle={onToggle} onOpen={onOpenTask} />
                ) : (
                  <EmailRow key={r.key} item={r.item} section={s.id} onOpen={onOpen} onMoveToInbox={onMoveToInbox} />
                ),
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const ROW = "group flex items-start gap-3.5 border-b border-zinc-100 px-4 py-3.5 last:border-0 sm:px-5 dark:border-zinc-900";
const TAG = "rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold";
const TAG_HOT = `${TAG} bg-cherry/10 text-cherry-deep dark:bg-cherry/20 dark:text-[#ff4d6d]`;
const TAG_PLAIN = `${TAG} bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200`;

function TaskRow({ task: t, overdue, hot, onToggle, onOpen }: { task: TaskItem; overdue: boolean; hot: boolean; onToggle: (t: TaskItem) => void; onOpen: (t: TaskItem) => void }) {
  const done = !!t.doneAt;
  return (
    <li className={`${ROW} transition-opacity ${done ? "opacity-50" : ""}`}>
      <button
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`}
        onClick={() => onToggle(t)}
        className={`mt-0.5 grid h-[1.35rem] w-[1.35rem] shrink-0 place-items-center rounded-full border-2 transition-colors ${
          done ? "border-cherry bg-cherry text-white" : t.priority === "high" || hot ? "border-cherry/70 hover:bg-cherry/10" : "border-zinc-300 hover:border-zinc-500 dark:border-zinc-600"
        }`}
      >
        {done && (
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        )}
      </button>
      <button onClick={() => onOpen(t)} className="min-w-0 flex-1 text-left">
        <span className={`block text-[0.9375rem] font-medium leading-snug tracking-[-0.01em] ${done ? "line-through decoration-zinc-400" : ""}`}>{t.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.7812rem] text-zinc-500 dark:text-zinc-400">
          {overdue && t.dueDate && !done && <span className={TAG_HOT}>{dueLabel(t.dueDate).text}</span>}
          {t.priority === "high" && !overdue && !done && <span className={TAG_HOT}>Urgent</span>}
          <span className="min-w-0 truncate">
            {t.from ?? "Unknown sender"}
            {t.subject ? ` · ${t.subject}` : ""}
          </span>
        </span>
      </button>
    </li>
  );
}

function EmailRow({ item, section, onOpen, onMoveToInbox }: { item: FeedItem; section: TimelineSectionId; onOpen: (i: FeedItem) => void; onMoveToInbox: (i: FeedItem) => void }) {
  const sender = item.from.name ?? item.from.email ?? "Unknown sender";
  const due = item.rank?.dueDate;
  const tag =
    section === "overdue" && due
      ? { text: dueLabel(due).text, hot: true }
      : section === "follow_up"
        ? { text: `Waiting since ${shortDate(new Date(item.lastMessageAt))}`, hot: false }
        : section === "no_date"
          ? null
          : due
            ? { text: "Due", hot: section === "today" }
            : item.snoozeUntil
              ? { text: "Back", hot: false }
              : null;
  return (
    <li className={`${ROW} transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/70`}>
      {/* The mail mark: this row is a whole email, not a task. */}
      <span aria-hidden className="mt-0.5 grid h-[1.35rem] w-[1.35rem] shrink-0 place-items-center text-zinc-400 dark:text-zinc-500">
        <svg viewBox="0 0 24 24" className="h-[1.1rem] w-[1.1rem]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
          <path d="m4 7.5 8 5.5 8-5.5" />
        </svg>
      </span>
      <button onClick={() => onOpen(item)} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[0.9375rem] font-medium leading-snug tracking-[-0.01em]">{item.subject ?? "(no subject)"}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.7812rem] text-zinc-500 dark:text-zinc-400">
          {tag && <span className={tag.hot ? TAG_HOT : TAG_PLAIN}>{tag.text}</span>}
          <span className="min-w-0 truncate">{sender}</span>
        </span>
      </button>
      {/* An AI-picked Needs action email is in the Inbox already (D126). */}
      {!item.autoTodo && <button
        onClick={() => onMoveToInbox(item)}
        aria-label="Move to inbox"
        title="Move to inbox"
        className="-mr-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-ink dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-white"
      >
        <svg viewBox="0 0 24 24" className="h-[1.15rem] w-[1.15rem]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 13h4l1.5 3h5L16 13h4M4 13l2.5-7h11L20 13v6H4z" />
        </svg>
      </button>}
    </li>
  );
}

/** "Due today", "Was due Dec 20", "Due Fri": soon is today, tomorrow or past. */
export function dueLabel(date: string, now = new Date()): { text: string; soon: boolean } {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = date.split("-").map(Number);
  const days = Math.round((Date.UTC(y, m - 1, d) - today) / 86_400_000);
  const at = new Date(Date.UTC(y, m - 1, d));
  const short = at.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  if (days < 0) return { text: `Was due ${short}`, soon: true };
  if (days === 0) return { text: "Due today", soon: true };
  if (days === 1) return { text: "Due tomorrow", soon: true };
  if (days < 7) return { text: `Due ${at.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })}`, soon: false };
  return { text: `Due ${short}`, soon: false };
}
