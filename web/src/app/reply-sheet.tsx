"use client";

import { useEscape } from "./use-escape";
import { DiscardSheet } from "./discard-sheet";
import { useBackStep } from "./use-back-step";
import { Alien } from "./alien";
import { useEffect, useRef, useState } from "react";
import { useKeyboardInset } from "@/lib/keyboard";
import { api, ApiError, limitMessage } from "@/lib/api";
import { appendWords, useDictation } from "@/lib/dictation";
import { AttachButton, AttachmentList, FILE_ERRORS, sendInit, useAttachments } from "./attach";

const ERRORS: Record<string, string> = {
  already_sent: "This reply was already sent.",
  send_in_progress: "This reply is already being sent.",
  nothing_to_reply_to: "There is no message to reply to in this conversation.",
  gmail_error: "Gmail didn't accept the reply. Nothing was sent; try again.",
  invalid_text: "Write something first.",
  ...FILE_ERRORS,
};

function message(err: unknown): string {
  const limited = limitMessage(err);
  if (limited) return limited;
  if (err instanceof ApiError)
    return ERRORS[err.code] ?? `Something went wrong (${err.code}).`;
  if (typeof navigator !== "undefined" && !navigator.onLine)
    return "You're offline. Try again when you're connected.";
  return "Something went wrong. Try again.";
}

/**
 * Quick reply (D67, D78): a small bubble from the alien button. Type, or tap the alien and talk. Your words go into the box exactly as you said
 * them (filler words dropped), you can edit them, and nothing is sent until you tap Send.
 * "Draft with AI" hands what you wrote to the AI composer instead.
 */
/** Shared with the AI composer, so switching to it keeps one step in the history. */
export const REPLY_HASH = "#reply";

export function ReplySheet({
  threadId,
  to,
  subject,
  canMarkDone,
  onClose,
  onSent,
  onDraftWithAi,
  onAuthError,
}: {
  threadId: string;
  to: string;
  subject: string | null;
  /** In the inbox: offer "Mark done after sending". */
  canMarkDone: boolean;
  onClose: () => void;
  onSent: (markDone: boolean) => void;
  /** D108: the files attached so far go along to the AI composer. */
  onDraftWithAi: (points: string, files: File[]) => void;
  onAuthError: (e: unknown) => void;
}) {
  const keyboard = useKeyboardInset();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [markDone, setMarkDone] = useState(true);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const attach = useAttachments();
  // The reply saved on the server, so a retry after a failed send never sends it twice.
  const draftId = useRef<string | null>(null);
  // A send that may have gone through: no second way to send (D67).
  const [unsure, setUnsure] = useState(false);
  const voice = useDictation({
    onText: (words) => setText((t) => appendWords(t, words)),
    onAuthError,
  });
  const { recording, transcribing, levels, clock } = voice;

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) onAuthError(err);
    setError(message(err));
  };

  useEffect(() => {
    // A keyboard or mouse: start typing right away. Phones wait, so the mic is easy to reach.
    if (window.matchMedia("(pointer: fine)").matches) box.current?.focus();
  }, []);

  const send = async () => {
    const body = text.trim();
    if (!body || sending || recording || transcribing) return;
    setError(null);
    voice.setError(null);
    setSending(true);
    try {
      if (!draftId.current) {
        const d = await api<{ id: string }>("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ threadId, text: body }),
        });
        draftId.current = d.id;
      }
      await api(`/api/drafts/${draftId.current}/send`, sendInit({ text: body }, attach.files));
      onSent(canMarkDone && markDone);
    } catch (err) {
      // Not sure it went (a dropped connection): say so, rather than invite a second send.
      if (!(err instanceof ApiError) && draftId.current) {
        setUnsure(true);
        setError(
          "We couldn't confirm it was sent. Check your Sent folder before trying again.",
        );
      } else fail(err);
      setSending(false);
    }
  };

  // D127: back gesture, Esc or × close it; with something typed, Evok asks in its own sheet.
  const [askDiscard, setAskDiscard] = useState(false);
  const dirty = Boolean(text.trim() || attach.files.length);
  const close = () => {
    if (sending) return;
    if (askDiscard) return setAskDiscard(false);
    if (dirty) return setAskDiscard(true);
    onClose();
  };

  const busy = sending || transcribing;
  useEscape(close);
  useBackStep(true, REPLY_HASH, () => {
    if (sending) return false;
    if (dirty) {
      setAskDiscard(true);
      return false;
    }
    onClose();
  });
  const level = levels.length
    ? levels.reduce((a, b) => a + b, 0) / levels.length
    : 0;
  return (
    <div
      role="dialog"
      aria-modal
      aria-label={`Reply to ${to}`}
      className="fixed inset-0 z-40"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void send();
        }
      }}
    >
      <button
        aria-label="Close"
        tabIndex={-1}
        onClick={close}
        className="absolute inset-0 bg-ink/20 backdrop-blur-[1px]"
      />
      {/* D78: a small bubble that grows out of the alien's corner (bottom right), above the keyboard. */}
      <div
        className="animate-bubble absolute right-3 flex w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-y-auto overscroll-contain rounded-[1.75rem] bg-paper p-4 shadow-float ring-1 ring-black/5 sm:right-6 dark:bg-zinc-900 dark:ring-white/10"
        style={{
          bottom: `calc(${keyboard}px + env(safe-area-inset-bottom) + 0.75rem)`,
          maxHeight: `calc(100dvh - ${keyboard}px - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 1.5rem)`,
        }}
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow truncate">Reply to {to}</p>
            <h2 className="truncate text-[0.9375rem] font-semibold leading-tight">
              {subject ?? "(no subject)"}
            </h2>
          </div>
          <button
            onClick={close}
            disabled={sending}
            aria-label="Cancel"
            title="Cancel (Esc)"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-lg leading-none text-zinc-500 hover:bg-zinc-200/70 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            ×
          </button>
        </div>

        <textarea
          ref={box}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          maxLength={20000}
          disabled={sending}
          aria-label="Your reply"
          placeholder="Type your reply, or tap the alien and talk"
          className="block w-full resize-none rounded-[1.25rem] border border-zinc-200 bg-card px-4 py-3 text-[0.9375rem] leading-relaxed outline-none placeholder:text-zinc-400 focus:border-ink focus:ring-4 focus:ring-cherry/25 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-zinc-400"
        />

        <div className="mt-3 flex items-center justify-between gap-2">
          {/* Tap the alien to talk, tap again to stop (like a dictation app). */}
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (recording) return voice.stop();
                setError(null);
                void voice.start();
              }}
              disabled={busy}
              aria-pressed={recording}
              aria-label={recording ? "Stop recording" : "Talk to reply"}
              title={recording ? "Stop" : "Talk"}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-cherry transition-transform duration-100 hover:scale-110 active:scale-95 disabled:opacity-60"
              style={
                recording
                  ? { transform: `scale(${1.05 + level * 0.25})` }
                  : undefined
              }
            >
              <Alien
                mood={
                  recording ? "listening" : transcribing ? "thinking" : "idle"
                }
                level={level}
                className={`h-10 w-10 ${recording ? "alien-solo alien-solo-live" : "alien-solo"}`}
              />
            </button>
            <span
              className="truncate text-sm font-medium text-zinc-500"
              aria-live="polite"
            >
              {recording ? (
                <span className="font-mono tabular-nums text-cherry">
                  {clock}
                </span>
              ) : transcribing ? (
                "Writing it down…"
              ) : (
                "Tap to talk"
              )}
            </span>
          </div>
          <AttachButton onPick={attach.add} disabled={busy} className="ml-auto" />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!text.trim() || busy || recording}
            className="btn-cherry h-11 shrink-0 px-5 text-sm disabled:opacity-40"
            title="Send (Ctrl+Enter)"
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-zinc-500">
          {canMarkDone ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={markDone}
                onChange={(e) => setMarkDone(e.target.checked)}
                className="accent-cherry"
              />
              Mark done after sending
            </label>
          ) : (
            <span>Sent exactly as written.</span>
          )}
          <button
            onClick={() => onDraftWithAi(text.trim(), attach.files)}
            disabled={busy || recording || unsure}
            className="font-medium underline-offset-2 hover:text-ink hover:underline disabled:opacity-40 dark:hover:text-white"
          >
            Draft with AI instead
          </button>
        </div>
        <p className="mt-2 text-[0.6875rem] text-zinc-400">
          Voice is turned into text, then the audio is discarded.
        </p>

        <AttachmentList files={attach.files} onRemove={attach.remove} disabled={sending} />
        {(error ?? attach.error ?? voice.error) && (
          <p
            role="alert"
            className="mt-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry"
          >
            {error ?? attach.error ?? voice.error}
          </p>
        )}
      </div>
      {askDiscard && (
        <DiscardSheet
          what="reply"
          onDiscard={() => {
            setAskDiscard(false);
            onClose();
          }}
          onKeep={() => setAskDiscard(false)}
        />
      )}
    </div>
  );
}
