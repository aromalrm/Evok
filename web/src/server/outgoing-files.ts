import "server-only";
import { isBlockedName, MAX_FILES, MAX_TOTAL_BYTES } from "@/lib/attach-limits";
import type { OutgoingFile } from "./drafts/mime";
import { HttpError } from "./http";

/** Files attached to an email the user sends (D108). They pass straight through to Gmail and are never stored or logged by Evok. */
/** Checks the count, total size and type of the files, in that order. */
export function checkFiles(files: { name: string; size: number }[]): void {
  if (files.length > MAX_FILES) throw new HttpError(400, "too_many_files");
  if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) throw new HttpError(413, "files_too_large");
  if (files.some((f) => isBlockedName(f.name))) throw new HttpError(400, "blocked_file_type");
}

/**
 * Reads a send request. Plain JSON, as before, or multipart/form-data with the same JSON in a
 * "payload" field and each attached file in a "file" field.
 */
export async function readSendRequest(request: Request): Promise<{ body: unknown; files: OutgoingFile[] }> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) {
    try {
      return { body: await request.json(), files: [] };
    } catch {
      throw new HttpError(400, "invalid_body");
    }
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_TOTAL_BYTES + 400_000) throw new HttpError(413, "files_too_large");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const payload = form.get("payload");
  let body: unknown;
  try {
    body = typeof payload === "string" ? JSON.parse(payload) : null;
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const parts = form.getAll("file");
  if (parts.some((p) => typeof p === "string")) throw new HttpError(400, "invalid_file");
  const blobs = parts as File[];
  checkFiles(blobs.map((f) => ({ name: f.name || "attachment", size: f.size })));
  const files = await Promise.all(
    blobs.map(async (f) => ({ name: f.name || "attachment", type: f.type || "application/octet-stream", data: new Uint8Array(await f.arrayBuffer()) })),
  );
  return { body, files };
}
