"use client";

import { useEffect, useRef, useState } from "react";
import { useKeyboardInset } from "@/lib/keyboard";
import { api, ApiError, limitMessage } from "@/lib/api";

const ERRORS: Record<string, string> = {
  server_not_configured: "Voice isn't set up on the server yet (OPENAI_API_KEY). You can still type.",
  transcription_failed: "Couldn't hear that clearly. Try again, or type it.",
  audio_too_large: "That recording is too long. Try a shorter one.",
  empty_audio: "Didn't catch anything. Tap the mic and speak.",
  already_sent: "This reply was already sent.",
  send_in_progress: "This reply is already being sent.",
  nothing_to_reply_to: "There is no message to reply to in this conversation.",
  gmail_error: "Gmail didn't accept the reply. Nothing was sent; try again.",
  invalid_text: "Write something first.",
};

function message(err: unknown): string {
  const limited = limitMessage(err);
  if (limited) return limited;
  if (err instanceof ApiError) return ERRORS[err.code] ?? `Something went wrong (${err.code}).`;
  if (typeof navigator !== "undefined" && !navigator.onLine) return "You're offline. Try again when you're connected.";
  return "Something went wrong. Try again.";
}

/** Longest single recording; well under the 4 MB upload limit. */
const MAX_RECORDING_MS = 120_000;
const BARS = 5;

/**
 * Quick reply (D67): type, or tap the mic and talk. Your words go into the box exactly as you said
 * them (filler words dropped), you can edit them, and nothing is sent until you tap Send.
 * "Draft with AI" hands what you wrote to the AI composer instead.
 */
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
  onDraftWithAi: (points: string) => void;
  onAuthError: (e: unknown) => void;
}) {
  const keyboard = useKeyboardInset();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [markDone, setMarkDone] = useState(true);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const box = useRef<HTMLTextAreaElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const cleanup = useRef<() => void>(() => {});
  // The reply saved on the server, so a retry after a failed send never sends it twice.
  const draftId = useRef<string | null>(null);
  const closed = useRef(false);
  // Set from the tap until recording starts, so a second tap can't open a second microphone.
  const starting = useRef(false);
  // A send that may have gone through: no second way to send (D67).
  const [unsure, setUnsure] = useState(false);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) onAuthError(err);
    setError(message(err));
  };

  useEffect(() => {
    closed.current = false;
    // A keyboard or mouse: start typing right away. Phones wait, so the mic is easy to reach.
    if (window.matchMedia("(pointer: fine)").matches) box.current?.focus();
    return () => {
      closed.current = true;
      cleanup.current();
    };
  }, []);

  const stop = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    setRecording(false);
  };

  const start = async () => {
    if (recording || transcribing || sending || starting.current) return;
    setError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Voice isn't supported in this browser. Type your reply instead.");
      return;
    }
    starting.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      starting.current = false;
      setError("Microphone not available. Allow microphone access, or type your reply.");
      return;
    }
    if (closed.current) {
      starting.current = false;
      return stream.getTracks().forEach((t) => t.stop());
    }

    // A small live level meter, so you can see it's listening.
    let ctx: AudioContext | null = null;
    let raf = 0;
    try {
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const step = Math.floor(data.length / BARS);
        setLevels(Array.from({ length: BARS }, (_, i) => Math.min(1, (data[i * step + 1] ?? 0) / 200)));
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* no meter: recording still works */
    }
    const began = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - began;
      setSeconds(Math.floor(elapsed / 1000));
      if (elapsed >= MAX_RECORDING_MS) stop();
    }, 250);
    cleanup.current = () => {
      clearInterval(timer);
      cancelAnimationFrame(raf);
      void ctx?.close().catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
      if (recorder.current?.state === "recording") recorder.current.stop();
    };

    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream);
    } catch {
      cleanup.current();
      cleanup.current = () => {};
      starting.current = false;
      setError("Voice isn't supported in this browser. Type your reply instead.");
      return;
    }
    chunks.current = [];
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.onstop = async () => {
      cleanup.current();
      cleanup.current = () => {};
      setLevels(Array(BARS).fill(0));
      const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
      chunks.current = [];
      if (blob.size === 0 || closed.current) return;
      setTranscribing(true);
      try {
        const res = await api<{ text: string }>("/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": blob.type.split(";")[0] || "audio/webm" },
          body: blob,
        });
        if (closed.current) return;
        if (res.text) setText((t) => (t.trim() ? `${t.trimEnd()} ${res.text}` : res.text));
        else setError("Didn't catch anything. Tap the mic and speak.");
      } catch (err) {
        if (!closed.current) fail(err);
      } finally {
        if (!closed.current) setTranscribing(false);
      }
    };
    recorder.current = rec;
    try {
      rec.start();
    } catch {
      cleanup.current();
      cleanup.current = () => {};
      recorder.current = null;
      starting.current = false;
      setError("Couldn't start recording. Type your reply instead.");
      return;
    }
    starting.current = false;
    setSeconds(0);
    setRecording(true);
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending || recording || transcribing) return;
    setError(null);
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
      await api(`/api/drafts/${draftId.current}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: body }),
      });
      onSent(canMarkDone && markDone);
    } catch (err) {
      // Not sure it went (a dropped connection): say so, rather than invite a second send.
      if (!(err instanceof ApiError) && draftId.current) {
        setUnsure(true);
        setError("We couldn't confirm it was sent. Check your Sent folder before trying again.");
      } else fail(err);
      setSending(false);
    }
  };

  const close = () => {
    if (sending) return;
    if (text.trim() && !window.confirm("Discard this reply?")) return;
    onClose();
  };

  const busy = sending || transcribing;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div
      role="dialog"
      aria-modal
      aria-label={`Reply to ${to}`}
      className="fixed inset-0 z-40 flex items-end justify-center sm:items-center"
      style={keyboard ? { paddingBottom: keyboard } : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void send();
        }
      }}
    >
      <button aria-label="Close" tabIndex={-1} onClick={close} className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" />
      <div
        className="relative flex max-h-[92dvh] w-full max-w-lg animate-rise flex-col overflow-y-auto overscroll-contain rounded-t-[2rem] bg-paper p-5 pb-safe-6 shadow-float sm:rounded-[2rem] sm:pb-5 dark:bg-zinc-900"
        style={keyboard ? { maxHeight: `calc(100dvh - ${keyboard}px - 1rem)` } : undefined}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Reply to {to}</p>
            <h2 className="truncate text-xl font-semibold leading-tight tracking-[-0.03em]">{subject ?? "(no subject)"}</h2>
          </div>
          <button onClick={close} disabled={sending} className="shrink-0 rounded-full px-3 py-1 text-sm text-zinc-500 hover:bg-zinc-200/70 disabled:opacity-40 dark:hover:bg-zinc-800">
            Cancel
          </button>
        </div>

        <div className="relative">
          <textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            maxLength={20000}
            disabled={sending}
            aria-label="Your reply"
            placeholder="Type your reply, or tap the mic and talk"
            className="block w-full resize-none rounded-[1.4rem] border border-zinc-200 bg-card px-4 py-3 pb-16 text-[15px] leading-relaxed outline-none placeholder:text-zinc-400 focus:border-ink focus:ring-4 focus:ring-cherry/25 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-zinc-400"
          />
          <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2">
            {/* Tap to talk, tap again to stop (like a dictation app) */}
            <button
              type="button"
              onClick={() => (recording ? stop() : void start())}
              disabled={busy}
              aria-pressed={recording}
              aria-label={recording ? "Stop recording" : "Talk to reply"}
              className={`flex h-11 items-center gap-2 rounded-full pl-1 pr-4 text-sm font-semibold transition ${
                recording ? "bg-cherry text-white shadow-[0_8px_24px_-6px_rgb(210_4_45/0.6)]" : "bg-zinc-100 text-ink hover:bg-zinc-200 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700"
              } disabled:opacity-50`}
            >
              <span className={`grid h-9 w-9 place-items-center rounded-full ${recording ? "bg-white/20" : "bg-cherry text-white"}`}>
                {recording ? (
                  <span className="h-3 w-3 rounded-[3px] bg-white" />
                ) : transcribing ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                ) : (
                  <svg viewBox="0 0 24 24" className="h-[1.15rem] w-[1.15rem]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="9" y="3" width="6" height="11" rx="3" />
                    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
                  </svg>
                )}
              </span>
              {recording ? (
                <>
                  <span aria-hidden className="flex h-4 items-center gap-[3px]">
                    {levels.map((l, i) => (
                      <span key={i} className="w-[3px] rounded-full bg-white transition-[height] duration-75" style={{ height: `${25 + l * 75}%` }} />
                    ))}
                  </span>
                  <span className="font-mono tabular-nums">{clock}</span>
                </>
              ) : transcribing ? (
                "Writing it down…"
              ) : (
                "Talk"
              )}
            </button>
            <button
              type="button"
              onClick={() => void send()}
              disabled={!text.trim() || busy || recording}
              className="btn-cherry h-11 px-5 text-sm disabled:opacity-40"
              title="Send (Ctrl+Enter)"
            >
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-zinc-500">
          {canMarkDone ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} className="accent-cherry" />
              Mark done after sending
            </label>
          ) : (
            <span>Sent exactly as written.</span>
          )}
          <button onClick={() => onDraftWithAi(text.trim())} disabled={busy || recording || unsure} className="font-medium underline-offset-2 hover:text-ink hover:underline disabled:opacity-40 dark:hover:text-white">
            Draft with AI instead
          </button>
        </div>
        <p className="mt-2 text-[11px] text-zinc-400">Voice is turned into text, then the audio is discarded.</p>

        {error && (
          <p role="alert" className="mt-3 rounded-2xl bg-cherry/10 px-4 py-3 text-sm text-cherry-deep dark:text-cherry">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
