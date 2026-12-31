"use client";

import { useRef, useState } from "react";
import { formatBytes, isBlockedName, MAX_FILES, MAX_TOTAL_BYTES } from "@/lib/attach-limits";

/** D108: what each refusal means, from the browser's own check or the server's. */
export const FILE_ERRORS: Record<string, string> = {
  too_many_files: `You can attach up to ${MAX_FILES} files.`,
  files_too_large: `Files can be ${formatBytes(MAX_TOTAL_BYTES)} in all. For bigger files, share a link instead.`,
  blocked_file_type: "Gmail doesn't allow that type of file, like .exe. Nothing was sent.",
  invalid_file: "That file couldn't be read. Try attaching it again.",
};

/** Files picked for one email, checked as they are added so a send never fails on them. */
export function useAttachments(initial: File[] = []) {
  const [files, setFiles] = useState<File[]>(initial);
  const [error, setError] = useState<string | null>(null);
  const add = (list: FileList | File[] | null) => {
    if (!list) return;
    const next = [...files];
    let refused: string | null = null;
    for (const f of Array.from(list)) {
      if (isBlockedName(f.name)) refused = "Gmail doesn't allow that type of file, like .exe.";
      else if (next.length >= MAX_FILES) refused = FILE_ERRORS.too_many_files;
      else if (next.reduce((n, x) => n + x.size, 0) + f.size > MAX_TOTAL_BYTES) refused = FILE_ERRORS.files_too_large;
      else next.push(f);
    }
    setFiles(next);
    setError(refused);
  };
  const remove = (i: number) => {
    setFiles((fs) => fs.filter((_, j) => j !== i));
    setError(null);
  };
  return { files, add, remove, error, clear: () => setFiles([]) };
}

/** JSON as before; with files, the same JSON in "payload" plus each file (D108). */
export function sendInit(json: Record<string, unknown>, files: File[]): RequestInit {
  if (files.length === 0) {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) };
  }
  const form = new FormData();
  form.append("payload", JSON.stringify(json));
  for (const f of files) form.append("file", f, f.name);
  return { method: "POST", body: form };
}

/** A paperclip that opens the file picker. */
export function AttachButton({ onPick, disabled, className = "" }: { onPick: (files: FileList | null) => void; disabled?: boolean; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onPick(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled}
        aria-label="Attach files"
        title="Attach files"
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-200/70 hover:text-ink disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-white ${className}`}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m21.4 11.6-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8" />
        </svg>
      </button>
    </>
  );
}

/** The attached files as chips, each with its size and a remove button. */
export function AttachmentList({ files, onRemove, disabled }: { files: File[]; onRemove: (i: number) => void; disabled?: boolean }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="flex flex-wrap gap-2 py-2">
      {files.map((f, i) => (
        <li key={`${f.name}:${f.size}:${i}`} className="flex max-w-full items-center gap-2 rounded-full bg-zinc-100 py-1.5 pl-3 pr-1.5 text-sm dark:bg-zinc-800">
          <span className="min-w-0 truncate font-medium">{f.name}</span>
          <span className="shrink-0 text-xs text-zinc-500">{formatBytes(f.size)}</span>
          <button
            type="button"
            onClick={() => onRemove(i)}
            disabled={disabled}
            aria-label={`Remove ${f.name}`}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-zinc-500 hover:bg-zinc-200 hover:text-ink disabled:opacity-40 dark:hover:bg-zinc-700 dark:hover:text-white"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
