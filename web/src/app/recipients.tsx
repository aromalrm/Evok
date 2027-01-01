"use client";

import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import { useEscape } from "./use-escape";

/** D108: recipient suggestions, fetched once per page load and filtered here as you type. */
export type Contact = { email: string; name: string | null };

let cache: Promise<Contact[]> | null = null;
function loadContacts(): Promise<Contact[]> {
  cache ??= api<{ contacts: Contact[] }>("/api/contacts")
    .then((r) => r.contacts)
    .catch(() => {
      cache = null; // try again next time a compose sheet opens
      return [];
    });
  return cache;
}

/** Forgets the list (at sign-out), so the next person on this tab never sees it. */
export function clearContacts() {
  cache = null;
}

/** The part being typed: whatever follows the last comma or semicolon. */
function lastToken(value: string): string {
  return value.split(/[,;]/).pop()!.trim().toLowerCase();
}

/** Up to `limit` contacts whose address or a word of whose name starts with what is being typed. */
export function suggestFor(value: string, contacts: Contact[], limit = 5): Contact[] {
  const q = lastToken(value);
  if (!q) return [];
  const entered = new Set(
    value
      .split(/[,;]/)
      .slice(0, -1)
      .map((p) => (/<([^<>]+)>/.exec(p)?.[1] ?? p).trim().toLowerCase()),
  );
  const out: Contact[] = [];
  for (const c of contacts) {
    if (entered.has(c.email) || c.email === q) continue;
    const words = (c.name ?? "").toLowerCase().split(/\s+/);
    if (c.email.startsWith(q) || words.some((w) => w.startsWith(q)) || (c.name ?? "").toLowerCase().startsWith(q)) out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

/** Puts `email` in place of the part being typed, ready for the next address. */
export function applySuggestion(value: string, email: string): string {
  const cut = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
  const before = cut >= 0 ? `${value.slice(0, cut + 1).trimEnd()} ` : "";
  return `${before}${email}, `;
}

/** A To or Cc field that suggests people you write to, from Evok's own copy of your mail. */
export function RecipientField({
  label,
  value,
  onChange,
  autoFocus,
  className,
  trailing,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  className: string;
  trailing?: React.ReactNode;
}) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  useEffect(() => {
    let live = true;
    void loadContacts().then((c) => live && setContacts(c));
    return () => {
      live = false;
    };
  }, []);
  const list = open ? suggestFor(value, contacts) : [];
  const pick = (c: Contact) => {
    onChange(applySuggestion(value, c.email));
    setActive(0);
  };
  return (
    <div>
      <label className="flex items-center gap-3">
        <span className="w-12 shrink-0 text-[0.9375rem] text-zinc-500">{label}</span>
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (list.length === 0) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
            } else if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              pick(list[Math.min(active, list.length - 1)]);
            }
          }}
          type="email"
          multiple
          inputMode="email"
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={4000}
          role="combobox"
          aria-expanded={list.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={list.length ? `${id}-${Math.min(active, list.length - 1)}` : undefined}
          className={className}
        />
        {trailing}
      </label>
      {list.length > 0 && <CloseOnEscape onEscape={() => setOpen(false)} />}
      {list.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label={`Suggestions for ${label}`} className="-mx-2 mb-2 overflow-hidden rounded-2xl bg-card py-1 shadow-float ring-1 ring-black/5 dark:bg-zinc-950 dark:ring-white/10">
          {list.map((c, i) => (
            <li
              key={c.email}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keep focus in the field, so typing carries on after a pick.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(c)}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${i === active ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}
            >
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-cherry-soft text-sm font-bold text-cherry-deep dark:bg-cherry/20 dark:text-[#ff6b85]">
                {(c.name ?? c.email).charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0">
                {c.name && <span className="block truncate text-[0.9375rem] font-medium">{c.name}</span>}
                <span className={`block truncate ${c.name ? "text-xs text-zinc-500" : "text-[0.9375rem]"}`}>{c.email}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** While the list shows, Esc closes just the list: it sits on top of the sheet in the Esc stack. */
function CloseOnEscape({ onEscape }: { onEscape: () => void }) {
  useEscape(onEscape);
  return null;
}
