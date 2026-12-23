"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError, limitMessage } from "./api";

/** Longest single recording; well under the 4 MB upload limit. */
const MAX_RECORDING_MS = 120_000;
export const LEVEL_BARS = 5;

const ERRORS: Record<string, string> = {
  server_not_configured: "Voice isn't set up on the server yet (OPENAI_API_KEY). You can still type.",
  transcription_failed: "Couldn't hear that clearly. Try again, or type it.",
  audio_too_large: "That recording is too long. Try a shorter one.",
  empty_audio: "Didn't catch anything. Try again and speak.",
};

function message(err: unknown): string {
  const limited = limitMessage(err);
  if (limited) return limited;
  if (err instanceof ApiError) return ERRORS[err.code] ?? `Something went wrong (${err.code}).`;
  if (typeof navigator !== "undefined" && !navigator.onLine) return "You're offline. Try again when you're connected.";
  return "Something went wrong. Try again.";
}

/**
 * Dictation (D67, D68): records from the mic, then turns speech into the speaker's own words
 * through /api/transcribe and hands the text to `onText`. The audio is not kept.
 * One recording at a time; the mic is always released (on stop, on failure, on unmount).
 * `stop()` during start-up stops as soon as recording begins, so hold-to-talk works too.
 */
export function useDictation({ onText, onAuthError }: { onText: (text: string) => void; onAuthError: (e: unknown) => void }) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(LEVEL_BARS).fill(0));
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const cleanup = useRef<() => void>(() => {});
  const closed = useRef(false);
  // Set from the tap until recording starts, so a second tap can't open a second microphone.
  const starting = useRef(false);
  const stopWanted = useRef(false);
  const text = useRef(onText);
  const auth = useRef(onAuthError);
  useEffect(() => {
    text.current = onText;
    auth.current = onAuthError;
  });

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      cleanup.current();
    };
  }, []);

  const stop = () => {
    if (starting.current) stopWanted.current = true;
    if (recorder.current?.state === "recording") recorder.current.stop();
    setRecording(false);
  };

  const giveUp = (msg: string) => {
    cleanup.current();
    cleanup.current = () => {};
    recorder.current = null;
    starting.current = false;
    setError(msg);
  };

  const start = async () => {
    if (recorder.current?.state === "recording" || transcribing || starting.current) return;
    setError(null);
    stopWanted.current = false;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Voice isn't supported in this browser. Type instead.");
      return;
    }
    starting.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      starting.current = false;
      setError("Microphone not available. Allow microphone access, or type instead.");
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
      void ctx.resume().catch(() => {});
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const step = Math.floor(data.length / LEVEL_BARS);
        setLevels(Array.from({ length: LEVEL_BARS }, (_, i) => Math.min(1, (data[i * step + 1] ?? 0) / 200)));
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
      return giveUp("Voice isn't supported in this browser. Type instead.");
    }
    chunks.current = [];
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.onstop = async () => {
      cleanup.current();
      cleanup.current = () => {};
      setLevels(Array(LEVEL_BARS).fill(0));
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
        if (res.text) text.current(res.text);
        else setError(ERRORS.empty_audio);
      } catch (err) {
        if (closed.current) return;
        if (err instanceof ApiError && err.status === 401) auth.current(err);
        setError(message(err));
      } finally {
        if (!closed.current) setTranscribing(false);
      }
    };
    recorder.current = rec;
    try {
      rec.start();
    } catch {
      return giveUp("Couldn't start recording. Type instead.");
    }
    starting.current = false;
    setSeconds(0);
    setRecording(true);
    // Let go before the mic was ready (hold-to-talk): stop now.
    if (stopWanted.current) stop();
  };

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return { recording, transcribing, seconds, clock, levels, error, setError, start, stop };
}

/** Appends dictated words to what's already written, with one space between. */
export const appendWords = (before: string, words: string) => (before.trim() ? `${before.trimEnd()} ${words}` : words);
