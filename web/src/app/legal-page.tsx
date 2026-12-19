import Link from "next/link";
import { Wordmark } from "./onboarding";
import { LEGAL_EFFECTIVE_DATE, siteDetails } from "@/lib/site";
import { ThemeSwitch, ThemeToggle } from "./theme-switch";

/** Shared frame for the privacy policy and terms: readable prose, header and footer. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe border-b border-zinc-200/70 dark:border-zinc-800/70">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-5 sm:h-16">
          <Link href="/" aria-label="Evok home">
            <Wordmark />
          </Link>
          <div className="flex items-center gap-4">
            <ThemeToggle />
            <Link href="/" className="text-sm font-medium text-zinc-600 hover:text-ink dark:text-zinc-400 dark:hover:text-white">
              Back to Evok
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-16 pt-10">
        <h1 className="font-display text-5xl leading-none tracking-tight">{title}</h1>
        <p className="mt-3 text-sm text-zinc-500">Effective {LEGAL_EFFECTIVE_DATE}</p>
        <div className="legal mt-8">{children}</div>
      </main>
      <SiteFooter />
    </div>
  );
}

/** Contact line: the support address, or a plain note while it is not set yet. */
export function Contact() {
  const { supportEmail } = siteDetails();
  return supportEmail ? <a href={`mailto:${supportEmail}`}>{supportEmail}</a> : <span>the contact address shown in the app</span>;
}

export function Operator() {
  return <>{siteDetails().operator ?? "the developer of Evok"}</>;
}

export function SiteFooter() {
  const { operator, supportEmail } = siteDetails();
  return (
    <footer className="pb-safe-6 border-t border-zinc-200/70 dark:border-zinc-800/70">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-6 text-sm text-zinc-500">
        <p>© 2026 Evok{operator ? ` · ${operator}` : ""}</p>
        <nav className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Legal">
          <Link href="/privacy" className="hover:text-ink dark:hover:text-white">Privacy</Link>
          <Link href="/terms" className="hover:text-ink dark:hover:text-white">Terms</Link>
          {supportEmail && <a href={`mailto:${supportEmail}`} className="hover:text-ink dark:hover:text-white">Contact</a>}
          <Link href="/status" className="hover:text-ink dark:hover:text-white">Status</Link>
        </nav>
        <ThemeSwitch compact />
      </div>
    </footer>
  );
}
