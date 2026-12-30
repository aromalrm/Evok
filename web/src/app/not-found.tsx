import type { Metadata } from "next";
import { ErrorScreen } from "./error-screen";

export const metadata: Metadata = { title: "Page not found · Evok" };

/** D93: any address Evok doesn't have. */
export default function NotFound() {
  return (
    <ErrorScreen
      code="404"
      title="Page not found."
      message="This page doesn't exist. Head back to Evok and try again."
    />
  );
}
