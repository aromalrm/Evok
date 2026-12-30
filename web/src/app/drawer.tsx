"use client";

import { useEffect, useRef, useState } from "react";
import { FOLDERS, type FolderId } from "./mail";
import { usePreview } from "@/lib/preview-flag";

/**
 * D85: the phone menu, opened from the button at the top left. Getting around in one place: the
 * inbox and To-do, Gmail's folders, the AI's labels (which filter the inbox cards), and each
 * connected account with its own folders. Evok's own look; only the idea is borrowed.
 */

export type Category = "action" | "reply" | "fyi" | "promo";
export const LABELS: { id: Category; label: string; dot: string }[] = [
  { id: "action", label: "Needs action", dot: "bg-cherry" },
  { id: "reply", label: "Needs a reply", dot: "bg-amber-500" },
  { id: "fyi", label: "FYI", dot: "bg-sky-500" },
  { id: "promo", label: "Promotions", dot: "bg-violet-500" },
];

/** Folders shown before "Show more"; the rest follow. */
export const FIRST_FOLDERS: FolderId[] = ["all", "sent", "starred", "drafts"];
/** Folders under each account when it is opened. */
const ACCOUNT_FOLDERS: FolderId[] = ["all", "starred", "sent", "drafts"];

type Where = { tab: "inbox" | "later" | "mail" | "search"; folder: FolderId; accountId: string | null; label: Category | null };

export function Drawer({
  open,
  onClose,
  where,
  accounts,
  inboxCount,
  laterCount,
  labelCounts,
  onInbox,
  onTodo,
  onFolder,
  onLabel,
  onSettings,
}: {
  open: boolean;
  onClose: () => void;
  where: Where;
  accounts: { id: string; email: string }[];
  inboxCount: number | null;
  laterCount: number;
  labelCounts: Record<Category, number>;
  onInbox: () => void;
  onTodo: () => void;
  onFolder: (folder: FolderId, accountId: string | null) => void;
  onLabel: (label: Category) => void;
  onSettings: () => void;
}) {
  const [more, setMore] = useState(false);
  // D102 (preview, ?nav=next): Settings ends the list instead of covering its end.
  const next = usePreview("nav");
  const [expanded, setExpanded] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Escape closes; the page behind does not scroll while the menu is open.
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  const go = (fn: () => void) => () => {
    fn();
    onClose();
  };
  const multi = accounts.length > 1;
  const folders = FOLDERS.filter((f) => more || FIRST_FOLDERS.includes(f.id));
  const inFolder = (id: FolderId, accountId: string | null) =>
    where.tab === "mail" && where.folder === id && (accountId === null || where.accountId === accountId);

  return (
    <div className={`fixed inset-0 z-50 sm:hidden ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <button
        tabIndex={-1}
        aria-label="Close menu"
        onClick={onClose}
        className={`absolute inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        inert={!open}
        className={`absolute inset-y-0 left-0 flex w-[84vw] max-w-[21rem] flex-col bg-white shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] dark:bg-[#0c0c0e] ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <nav className="pt-safe min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
          <div className="h-5" />
          <Row icon={ICONS.inbox} label="Inbox" count={inboxCount} active={where.tab === "inbox" && !where.label} onClick={go(onInbox)} first />
          <Row icon={ICONS.todo} label="To-do" count={laterCount || null} active={where.tab === "later"} onClick={go(onTodo)} />
          {folders.map((f) => (
            <Row key={f.id} icon={<svg {...SVG}>{f.icon}</svg>} label={f.label} active={inFolder(f.id, null) && !multi} onClick={go(() => onFolder(f.id, null))} />
          ))}
          <button
            onClick={() => setMore((m) => !m)}
            className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[15px] text-zinc-500 active:bg-zinc-100 dark:text-zinc-400 dark:active:bg-white/5"
          >
            <span className="grid w-6 place-items-center">
              <svg {...SVG}>
                <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="3" />
              </svg>
            </span>
            {more ? "Show less" : "Show more"}
          </button>

          <Heading>Labels</Heading>
          {LABELS.map((l) => (
            <Row
              key={l.id}
              icon={<span className={`h-2.5 w-2.5 rounded-full ${l.dot}`} />}
              label={l.label}
              count={labelCounts[l.id] || null}
              active={where.tab === "inbox" && where.label === l.id}
              onClick={go(() => onLabel(l.id))}
            />
          ))}

          <Heading action={<a href="/api/auth/google/start?mode=add" aria-label="Add a Gmail account" className="grid h-8 w-8 place-items-center rounded-full text-zinc-500 active:bg-zinc-100 dark:active:bg-white/5"><svg {...SVG}><path d="M12 5v14M5 12h14" /></svg></a>}>
            Accounts
          </Heading>
          {accounts.map((a) => {
            const isOpen = expanded === a.id;
            return (
              <div key={a.id}>
                <button
                  onClick={() => setExpanded(isOpen ? null : a.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left active:bg-zinc-100 dark:active:bg-white/5"
                >
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-cherry text-[11px] font-bold uppercase text-white">{a.email.charAt(0)}</span>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{a.email}</span>
                  <svg {...SVG} className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${isOpen ? "rotate-180" : ""}`}>
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                {isOpen && (
                  <div className="ml-6 border-l border-zinc-200 pl-2 dark:border-zinc-800">
                    {FOLDERS.filter((f) => ACCOUNT_FOLDERS.includes(f.id)).map((f) => (
                      <Row key={f.id} small icon={<svg {...SVG}>{f.icon}</svg>} label={f.label} active={inFolder(f.id, a.id)} onClick={go(() => onFolder(f.id, a.id))} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {next && (
            <div className="mt-4 border-t border-zinc-200/80 pb-safe pt-3 dark:border-white/10">
              <Row icon={ICONS.settings} label="Settings" onClick={go(onSettings)} />
            </div>
          )}
        </nav>
        {!next && (
          <div className="pb-safe border-t border-zinc-200/80 px-3 py-2 dark:border-white/10">
            <Row icon={ICONS.settings} label="Settings" onClick={go(onSettings)} />
          </div>
        )}
      </div>
    </div>
  );
}

function Row({
  icon,
  label,
  count,
  active,
  onClick,
  first,
  small,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number | null;
  active?: boolean;
  onClick: () => void;
  first?: boolean;
  small?: boolean;
}) {
  return (
    <button
      data-first={first ? "" : undefined}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex w-full items-center gap-3.5 rounded-2xl px-3.5 text-left transition-colors ${small ? "py-2.5 text-[14px]" : "py-3 text-[15px]"} ${
        active ? "bg-cherry/10 font-semibold text-cherry-deep dark:bg-cherry/15 dark:text-[#ff4d6d]" : "text-ink active:bg-zinc-100 dark:text-zinc-100 dark:active:bg-white/5"
      }`}
    >
      <span className="grid w-6 shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className="text-[13px] tabular-nums text-zinc-400">{count}</span>}
    </button>
  );
}

function Heading({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mt-5 flex items-center justify-between px-3.5 pb-1">
      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-zinc-400">{children}</h2>
      {action}
    </div>
  );
}

const SVG = { viewBox: "0 0 24 24", className: "h-[1.3rem] w-[1.3rem]", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const ICONS = {
  inbox: (
    <svg {...SVG}>
      <path d="M4 13h4l1.5 3h5L16 13h4M4 13l2.5-7h11L20 13v6H4z" />
    </svg>
  ),
  todo: (
    <svg {...SVG}>
      <path d="m4 7 1.5 1.5L8.5 5.5M11 7h9M4 15.5l1.5 1.5 3-3M11 16h9" />
    </svg>
  ),
  settings: (
    <svg {...SVG}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5z" />
    </svg>
  ),
};
