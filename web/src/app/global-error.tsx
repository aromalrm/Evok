"use client";

import "./globals.css";
import { ErrorScreen, PILL } from "./error-screen";

/** D93: the last resort, when even the app's frame failed. It brings its own page and styles. */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest =
    error instanceof Error
      ? (error as Error & { digest?: string }).digest
      : undefined;
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col font-sans antialiased">
        <title>Something went wrong · Evok</title>
        <ErrorScreen
          code="500"
          title="Something went wrong."
          message="Evok couldn't start. Your mail is safe. Try again in a moment."
          action={
            <button onClick={() => retry()} className={PILL}>
              Try again
            </button>
          }
          reference={digest}
        />
      </body>
    </html>
  );
}
