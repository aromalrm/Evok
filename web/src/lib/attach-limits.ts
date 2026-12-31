/**
 * Limits for files attached to an email you send (D108), shared by the browser and the server.
 * Vercel caps a function's request body at 4.5 MB, so all files together stay under 4 MB.
 */
export const MAX_FILES = 10;
export const MAX_TOTAL_BYTES = 4_000_000;

/** File types Gmail refuses to send (its own list), refused before upload with a clear message. */
const BLOCKED = new Set(
  "ade adp apk appx appxbundle bat cab chm cmd com cpl diagcab diagcfg diagpkg dll dmg ex ex_ exe hta img ins iso isp jar jnlp js jse lib lnk mde mjs msc msi msix msixbundle msp mst nsh pif ps1 scr sct shb sys vb vbe vbs vhd vxd wsc wsf wsh xll".split(
    " ",
  ),
);

export function isBlockedName(name: string): boolean {
  const ext = /\.([^.]+)$/.exec(name.trim().toLowerCase())?.[1];
  return ext !== undefined && BLOCKED.has(ext);
}

/** "1.2 MB", "340 KB". */
export function formatBytes(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1000))} KB`;
}
