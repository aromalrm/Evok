"use client";

import type { TaskItem } from "@/lib/feed-types";

/**
 * D86: the AI's tasks at the top of To-do. Ticking one only marks the task done; the email it
 * came from stays where it is. Ticked tasks fade and can be ticked back for a day.
 */
export function TaskList({ tasks, onToggle, onOpen }: { tasks: TaskItem[]; onToggle: (t: TaskItem) => void; onOpen: (t: TaskItem) => void }) {
  const open = tasks.filter((t) => !t.doneAt).length;
  return (
    <section aria-labelledby="todo-tasks">
      <div className="mb-2.5 flex items-center gap-2 px-1">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-cherry" fill="currentColor" aria-hidden>
          <path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z" />
        </svg>
        <h2 id="todo-tasks" className="text-[13px] font-semibold text-zinc-700 dark:text-zinc-200">
          Tasks from your email
        </h2>
        <span className="text-[13px] text-zinc-400 tabular-nums">{open}</span>
        <span className="ml-auto hidden text-xs text-zinc-400 sm:inline">Found by Evok&apos;s AI</span>
      </div>
      <ul className="overflow-hidden rounded-[1.4rem] border border-zinc-200/80 bg-white/90 backdrop-blur-sm dark:border-zinc-800/80 dark:bg-zinc-950/70">
        {tasks.map((t) => {
          const done = !!t.doneAt;
          const due = t.dueDate ? dueLabel(t.dueDate) : null;
          return (
            <li key={t.id} className={`flex items-start gap-3.5 border-b border-zinc-100 px-4 py-3.5 transition-opacity last:border-0 sm:px-5 dark:border-zinc-900 ${done ? "opacity-50" : ""}`}>
              <button
                role="checkbox"
                aria-checked={done}
                aria-label={done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`}
                onClick={() => onToggle(t)}
                className={`mt-0.5 grid h-[1.35rem] w-[1.35rem] shrink-0 place-items-center rounded-full border-2 transition-colors ${
                  done ? "border-cherry bg-cherry text-white" : t.priority === "high" ? "border-cherry/70 hover:bg-cherry/10" : "border-zinc-300 hover:border-zinc-500 dark:border-zinc-600"
                }`}
              >
                {done && (
                  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                )}
              </button>
              <button onClick={() => onOpen(t)} className="min-w-0 flex-1 text-left">
                <span className={`block text-[15px] font-medium leading-snug tracking-[-0.01em] ${done ? "line-through decoration-zinc-400" : ""}`}>{t.title}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-zinc-500 dark:text-zinc-400">
                  {due && (
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${due.soon && !done ? "bg-cherry/10 text-cherry-deep dark:bg-cherry/20 dark:text-[#ff4d6d]" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"}`}>
                      {due.text}
                    </span>
                  )}
                  {t.priority === "high" && !due?.soon && !done && <span className="rounded-md bg-cherry/10 px-1.5 py-0.5 text-[11px] font-semibold text-cherry-deep dark:bg-cherry/20 dark:text-[#ff4d6d]">Urgent</span>}
                  <span className="min-w-0 truncate">
                    {t.from ?? "Unknown sender"}
                    {t.subject ? ` · ${t.subject}` : ""}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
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
