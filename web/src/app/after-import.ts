// Work that needs the person's full mail in Evok (learning their writing style reads their sent
// replies) waits for the background import the inbox starts at sign-in (D57), not just the
// quick first screen, which holds headers and previews only.
let imported: Promise<void> = Promise.resolve();

/** The inbox calls this when it starts the full import. */
export function importStarted(run: Promise<unknown>): void {
  imported = run.then(
    () => undefined,
    () => undefined,
  );
}

/** Runs once the full import is in (at once when none is running). */
export function afterImport(fn: () => void): void {
  void imported.then(fn);
}
