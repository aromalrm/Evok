import { Suspense } from "react";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/server/session";
import { InboxApp } from "./inbox-app";
import { SiteFooter } from "./legal-page";
import { Wordmark } from "./onboarding";

/**
 * Signed-out visitors (and Google's reviewers) get the public landing page rendered on the server,
 * with links to the privacy policy and terms (M12). Signed-in users get the app.
 */
export default function Home() {
  return (
    <Suspense fallback={<Splash />}>
      <Gate />
    </Suspense>
  );
}

async function Gate() {
  const signedIn = (await cookies()).has(SESSION_COOKIE);
  return <InboxApp signedIn={signedIn} footer={<SiteFooter />} />;
}

function Splash() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Wordmark className="animate-pulse text-4xl" />
    </div>
  );
}
