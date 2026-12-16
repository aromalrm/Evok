"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError, limitMessage } from "@/lib/api";

const ERRORS: Record<string, string> = {
  drafting_not_configured: "Drafting is not set up on the server yet (ANTHROPIC_API_KEY).",
  draft_declined: "Couldn't write a draft for this one. Try different points, or write it yourself.",
  server_not_configured: "Voice is not set up on the server yet (DEEPGRAM_API_KEY).",
  transcription_failed: "Couldn't transcribe that. Try again, or type your points.",
  audio_too_large: "That recording is too long. Try a shorter one.",
  already_sent: "This reply was already sent.",
  send_in_progress: "This reply is already being sent.",
  nothing_to_reply_to: "There is no message to reply to in this conversation.",
  gmail_error: "Gmail didn't accept the reply. Nothing was sent; try again.",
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
  toName,
  initialTone,
  onClose,
  onSent,
  onToneSaved,
  onAuthError,
}: {
  threadId: string;
  subject: string | null;
  toName?: string;
  initialTone: string | null;
  onClose: () => void;
  onSent: (markDone: boolean) => void;
  onToneSaved: (tone: string | null) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [points, setPoints] = useState("");
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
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

  const writeDraft = async () => {
    if (!points.trim()) return;
    setError(null);
    setPhase("drafting");
    try {
      const d = await api<{ id: string; text: string }>("/api/drafts", {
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
      await api(`/api/drafts/${draft.id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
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
  const field = "rounded-2xl border border-line bg-transparent px-3.5 py-3 text-[15px] leading-relaxed placeholder:text-muted/70";
  return (
    <div role="dialog" aria-modal aria-label="Reply" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button aria-label="Close" onClick={busy ? undefined : onClose} className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" />
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-y-auto rounded-t-[28px] bg-surface p-6 shadow-2xl sm:rounded-[28px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-2xl font-extrabold tracking-[-0.02em]">{toName ? `Reply to ${toName}` : "Reply"}</h2>
            <p className="truncate text-sm text-muted">{subject ?? "(no subject)"}</p>
          </div>
          <button onClick={onClose} disabled={busy} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted hover:bg-sunk hover:text-ink disabled:opacity-40">
            Cancel
          </button>
        </div>

        <div className="mt-6 flex flex-col items-center">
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
            className={`relative flex h-20 w-20 touch-none select-none items-center justify-center rounded-full transition-transform disabled:opacity-50 ${
              recording ? "scale-110 bg-hot text-white" : "bg-ink text-surface hover:opacity-90"
            }`}
          >
            {recording && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-hot/40" />}
            <MicIcon />
          </button>
          <p className="mt-3 text-sm font-semibold">{recording ? "Listening. Release when you're done." : transcribing ? "Transcribing…" : "Hold to talk"}</p>
          <p className="text-xs text-muted">Audio is transcribed, then discarded.</p>
        </div>

        <label className="mt-6 text-sm font-semibold" htmlFor="points">
          Or type what you want to say
        </label>
        <textarea
          id="points"
          value={points}
          onChange={(e) => setPoints(e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="“yes, Thursday works, I'll bring the slides”"
          className={`mt-1.5 resize-none ${field}`}
        />

        <div className="mt-2 text-xs text-muted">
          <button onClick={() => setShowTone((v) => !v)} className="rounded-full underline-offset-2 hover:text-ink hover:underline">
            {tone ? `Tone: ${tone}` : "Set a tone"}
          </button>
        </div>
        {showTone && (
          <input
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            onBlur={saveTone}
            maxLength={300}
            placeholder="e.g. friendly and brief, no exclamation marks"
            aria-label="Tone preference"
            className={`mt-2 ${field} py-2.5 text-sm`}
          />
        )}

        <button
          onClick={writeDraft}
          disabled={!points.trim() || busy || recording || transcribing}
          className={`mt-4 rounded-2xl py-3 font-semibold disabled:opacity-40 ${draft ? "border border-line hover:bg-sunk" : "bg-ink text-surface hover:opacity-90"}`}
        >
          {phase === "drafting" ? "Writing…" : draft ? "Rewrite draft" : "Write draft"}
        </button>

        {draft && (
          <>
            <label className="mt-6 text-sm font-semibold" htmlFor="draft">
              Draft <span className="font-normal text-muted">(edit anything before you send)</span>
            </label>
            <textarea
              id="draft"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              maxLength={20000}
              className={`mt-1.5 resize-y bg-sunk ${field}`}
            />
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} className="h-4 w-4 accent-[var(--ink)]" />
              Mark done after sending
            </label>
            <button
              onClick={send}
              disabled={!text.trim() || busy}
              className="mt-4 rounded-2xl bg-ink py-3.5 font-semibold text-surface hover:opacity-90 disabled:opacity-40"
            >
              {phase === "sending" ? "Sending…" : "Send"}
            </button>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-hot/12 px-3.5 py-2.5 text-sm text-ink">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
