"use client";

import { useEffect } from "react";
import { ErrorScreen, PILL } from "./error-screen";

/** D93: something broke while showing a page. Only the error's name and digest are logged, never its text. */
export default function PageError({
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
  useEffect(() => {
    console.error(
      "evok_alert page_error",
      error instanceof Error ? error.name : typeof error,
      digest ?? "",
    );
  }, [error, digest]);
  return (
    <ErrorScreen
      code="500"
      title="Something went wrong."
      message="Evok hit a problem showing this page. Your mail is safe. Try again, or head back to your inbox."
      action={
        <button onClick={() => retry()} className={PILL}>
          Try again
        </button>
      }
      reference={digest}
    />
  );
}
