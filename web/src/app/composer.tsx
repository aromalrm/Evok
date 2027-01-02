"use client";

import { useEscape } from "./use-escape";
import { BackArrow, DiscardSheet } from "./discard-sheet";
import { REPLY_HASH } from "./reply-sheet";
import { useBackStep } from "./use-back-step";
import { useEffect, useRef, useState } from "react";
import { useKeyboardInset } from "@/lib/keyboard";
import { api, ApiError, limitMessage } from "@/lib/api";
import { AttachButton, AttachmentList, FILE_ERRORS, sendInit, useAttachments } from "./attach";

const ERRORS: Record<string, string> = {
  drafting_not_configured: "Drafting is not set up on the server yet (OPENAI_API_KEY).",
  draft_declined: "Couldn't write a draft for this one. Try different points, or write it yourself.",
  server_not_configured: "Voice is not set up on the server yet (OPENAI_API_KEY).",
  transcription_failed: "Couldn't transcribe that. Try again, or type your points.",
  audio_too_large: "That recording is too long. Try a shorter one.",
  already_sent: "This reply was already sent.",
  send_in_progress: "This reply is already being sent.",
  nothing_to_reply_to: "There is no message to reply to in this conversation.",
  gmail_error: "Gmail didn't accept the reply. Nothing was sent; try again.",
  ...FILE_ERRORS,
};

function message(err: unknown): string {
  const limited = limitMessage(err);
  if (limited) return limited;
  if (err instanceof ApiError) return ERRORS[err.code] ?? `Something went wrong (${err.code}).`;
  if (!navigator.onLine) return "You're offline. Try again when you're connected.";
  return "Something went wrong. Try again.";
}

type Phase = "points" | "drafting" | "review" | "sending";

/**
 * Reply composer (PRD F5): hold to talk or type points, get a draft, edit it, tap Send.
 * Nothing is sent without the Send tap.
 */
export function Composer({
  threadId,
  subject,
  initialTone,
  initialPoints = "",
  initialFiles = [],
  onClose,
  onSent,
  onToneSaved,
  onAuthError,
}: {
  threadId: string;
  subject: string | null;
  initialTone: string | null;
  /** What the user already typed or said in the quick reply (D67). */
  initialPoints?: string;
  /** D108: files attached in the quick reply before switching to AI. */
  initialFiles?: File[];
  onClose: () => void;
  onSent: (markDone: boolean) => void;
  onToneSaved: (tone: string | null) => void;
  onAuthError: (e: unknown) => void;
}) {
  const keyboard = useKeyboardInset();
  const [points, setPoints] = useState(initialPoints);
  const attach = useAttachments(initialFiles);
  const [draft, setDraft] = useState<{ id: string; text: string; taste?: boolean } | null>(null);
  const [learning, setLearning] = useState<"busy" | "done" | "short" | null>(null);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("points");
  const [error, setError] = useState<string | null>(null);
  const [markDone, setMarkDone] = useState(true);
  const [tone, setTone] = useState(initialTone ?? "");
  const [showTone, setShowTone] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) onAuthError(err);
    setError(message(err));
  };

  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const startRecording = async () => {
    if (recording || transcribing) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        chunks.current = [];
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const res = await api<{ text: string }>("/api/transcribe", {
            method: "POST",
            headers: { "Content-Type": blob.type.split(";")[0] || "audio/webm" },
            body: blob,
          });
          if (res.text) setPoints((p) => (p.trim() ? `${p.trim()} ${res.text}` : res.text));
          else setError("Didn't catch anything. Hold the button while you speak.");
        } catch (err) {
          fail(err);
        } finally {
          setTranscribing(false);
        }
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setError("Microphone not available. Allow microphone access, or type your points.");
    }
  };

  const stopRecording = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    setRecording(false);
  };

  /** D115: learn Taste from sent replies without leaving the reply. */
  const learnStyle = async () => {
    setLearning("busy");
    try {
      const taste = await api<{ enabled: boolean }>("/api/taste/learn", { method: "POST" });
      // Tapping Learn my style here asks for drafts in the person's style: if Taste was switched
      // off in Settings, switch it back on, or the rewrite would ignore what was just learned.
      if (!taste.enabled) await api("/api/taste", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) });
      setLearning("done");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      setLearning(err instanceof ApiError && err.status === 422 ? "short" : null);
      if (!(err instanceof ApiError && err.status === 422)) setError(limitMessage(err) ?? "Couldn't learn your style. Try again in Settings.");
    }
  };

  const writeDraft = async () => {
    if (!points.trim()) return;
    setError(null);
    setPhase("drafting");
    try {
      const d = await api<{ id: string; text: string; taste?: boolean }>("/api/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, points }),
      });
      setDraft(d);
      setText(d.text);
      setPhase("review");
    } catch (err) {
      fail(err);
      setPhase(draft ? "review" : "points");
    }
  };

  const send = async () => {
    if (!draft || !text.trim()) return;
    setError(null);
    setPhase("sending");
    try {
      await api(`/api/drafts/${draft.id}/send`, sendInit({ text }, attach.files));
      onSent(markDone);
    } catch (err) {
      fail(err);
      setPhase("review");
    }
  };

  const saveTone = async () => {
    try {
      await api("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tonePreference: tone.trim() || null }),
      });
      onToneSaved(tone.trim() || null);
    } catch (err) {
      fail(err);
    }
  };

  const busy = phase === "drafting" || phase === "sending";
  // D127: the back arrow, back gesture or Esc; a written reply or draft is not lost without asking.
  const [askDiscard, setAskDiscard] = useState(false);
  const dirty = Boolean(points.trim() || text.trim() || attach.files.length);
  const close = () => {
    if (busy) return;
    if (askDiscard) return setAskDiscard(false);
    if (dirty) return setAskDiscard(true);
    onClose();
  };
  useEscape(close);
  useBackStep(true, REPLY_HASH, () => {
    if (busy) return false;
    if (dirty) {
      setAskDiscard(true);
      return false;
    }
    onClose();
  });
  return (
    <div role="dialog" aria-modal aria-label="Reply" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" style={keyboard ? { paddingBottom: keyboard } : undefined}>
      <button aria-label="Close" onClick={close} className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" />
      <div className="relative flex pb-safe-6 max-h-[92dvh] w-full max-w-lg flex-col overflow-y-auto overscroll-contain animate-rise rounded-t-[2rem] bg-paper p-5 shadow-float sm:pb-5 sm:rounded-[2rem] dark:bg-zinc-900" style={keyboard ? { maxHeight: `calc(100dvh - ${keyboard}px - 1rem)` } : undefined}>
        <div className="mb-3 flex items-center gap-2">
          <BackArrow onClick={close} disabled={busy} />
          <div className="min-w-0">
            <p className="eyebrow">Reply</p>
            <h2 className="truncate font-semibold text-3xl leading-tight tracking-[-0.04em]">{subject ?? "(no subject)"}</h2>
          </div>
        </div>

        <label className="text-sm font-medium" htmlFor="points">
          What do you want to say?
        </label>
        <div className="mt-1 flex gap-2">
          <textarea
            id="points"
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Type or hold the mic: “yes Thursday works, I'll bring the slides”"
            className="flex-1 resize-none rounded-2xl border border-zinc-200 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button
            type="button"
            aria-label={recording ? "Recording… release to stop" : "Hold to talk"}
            onPointerDown={(e) => {
              e.preventDefault();
              void startRecording();
            }}
            onPointerUp={stopRecording}
            onPointerLeave={stopRecording}
            onKeyDown={(e) => {
              if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                e.preventDefault();
                void startRecording();
              }
            }}
            onKeyUp={(e) => (e.key === " " || e.key === "Enter") && stopRecording()}
            disabled={transcribing || busy}
            className={`flex w-20 shrink-0 select-none flex-col items-center justify-center gap-1 rounded-2xl text-xs font-medium touch-none transition ${
              recording ? "scale-105 bg-cherry text-white ring-8 ring-cherry/20" : "bg-cherry text-white hover:brightness-95"
            } disabled:opacity-50`}
          >
            <span className="text-2xl" aria-hidden>
              {recording ? "●" : "🎙"}
            </span>
            {recording ? "Release" : transcribing ? "…" : "Hold to talk"}
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
          <button onClick={() => setShowTone((v) => !v)} className="underline-offset-2 hover:underline">
            Tone{tone ? `: ${tone}` : ""}
          </button>
          <span>Audio is transcribed, then discarded.</span>
        </div>
        {showTone && (
          <input
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            onBlur={saveTone}
            maxLength={300}
            placeholder="e.g. friendly and brief, no exclamation marks"
            aria-label="Tone preference"
            className="mt-2 rounded-2xl border border-zinc-200 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
        )}

        <button
          onClick={writeDraft}
          disabled={!points.trim() || busy || recording || transcribing}
          className="mt-3 btn-ghost py-2.5"
        >
          {phase === "drafting" ? "Writing…" : draft ? "Rewrite draft" : "Write draft"}
        </button>

        {draft && (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-medium" htmlFor="draft">
                Draft (edit anything before sending)
              </label>
              {/* D115: show when Taste shaped the draft, or offer to learn it in one tap. */}
              {draft.taste ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-cherry/10 px-2.5 py-1 text-xs font-semibold text-cherry-deep dark:bg-cherry/20 dark:text-[#ff6b85]">
                  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden>
                    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
                  </svg>
                  Sounds like you
                </span>
              ) : learning === "done" ? (
                <span role="status" className="text-xs font-medium text-zinc-500">Learned. Rewrite to use it.</span>
              ) : learning === "short" ? (
                <span role="status" className="text-xs font-medium text-zinc-500">Send a few replies first.</span>
              ) : (
                <button onClick={() => void learnStyle()} disabled={learning === "busy"} className="rounded-full px-2.5 py-1 text-xs font-semibold text-cherry-deep hover:bg-cherry/10 disabled:opacity-60 dark:text-[#ff6b85]">
                  {learning === "busy" ? "Learning…" : "Learn my style"}
                </button>
              )}
            </div>
            <textarea
              id="draft"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              maxLength={20000}
              className="mt-1 resize-y rounded-2xl border border-zinc-200 bg-card outline-none focus:border-ink focus:ring-4 focus:ring-cherry/30 px-3 py-2 text-sm leading-relaxed dark:border-zinc-700 dark:bg-zinc-900"
            />
            <div className="mt-3 flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} />
                Mark done after sending
              </label>
              <AttachButton onPick={attach.add} disabled={busy} />
            </div>
            <button
              onClick={send}
              disabled={!text.trim() || busy}
              className="mt-3 btn-ink py-3"
            >
              {phase === "sending" ? "Sending…" : "Send"}
            </button>
          </>
        )}

        <AttachmentList files={attach.files} onRemove={attach.remove} disabled={busy} />
        {(error ?? attach.error) && (
          <p role="alert" className="mt-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">
            {error ?? attach.error}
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
