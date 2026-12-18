import type { Metadata } from "next";
import Link from "next/link";
import { Contact, LegalPage, Operator } from "../legal-page";
import { GOVERNING_COUNTRY } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of service · Evok",
  description: "The terms for using Evok, the AI email triage app for Gmail.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service">
      <p>
        These terms are an agreement between you and <strong><Operator /></strong> (&ldquo;we&rdquo;) for your use of Evok. By signing in,
        you accept them. If you do not agree, please do not use Evok. Our <Link href="/privacy">privacy policy</Link> explains how we handle
        your data.
      </p>

      <h2>1. Who can use Evok</h2>
      <p>
        You must be at least 18 and able to enter a contract. You may connect only Gmail accounts you own or are authorised to manage, and
        you are responsible for what happens under your account.
      </p>

      <h2>2. What Evok does</h2>
      <p>
        Evok reads your Gmail to rank, summarise and search it, and acts on it when you ask: archiving (Done), snoozing (Later), sending
        replies you approve, and unsubscribing when you tap Unsubscribe. Gmail remains the place your email lives.
      </p>

      <h2>3. Beta</h2>
      <p>
        Evok is in beta and free. Features, limits (such as daily AI use) and availability may change, and Evok may be interrupted. If we
        ever introduce paid plans, we will tell you in advance and you will not be charged unless you agree.
      </p>

      <h2>4. AI is not perfect</h2>
      <p>
        Rankings, summaries, due dates, search answers and drafted replies are produced by AI and can be wrong or miss something important.
        Check anything that matters in the original email. Read every draft before you send it: once you send a reply, it is your message.
        Evok is not a substitute for professional, legal, medical or financial advice.
      </p>

      <h2>5. Acceptable use</h2>
      <p>Do not use Evok to:</p>
      <ul>
        <li>break the law, or send spam, harassment or anything that infringes others&apos; rights;</li>
        <li>access an account or data you are not authorised to access;</li>
        <li>probe, overload or disrupt Evok, get around its limits, or reverse-engineer it except where the law allows;</li>
        <li>resell Evok or use it to build a competing service.</li>
      </ul>
      <p>You must also follow Google&apos;s terms for your Google account.</p>

      <h2>6. Your content</h2>
      <p>
        Your email and everything you write stays yours. You give us permission to process it only as needed to run Evok for you, as
        described in the privacy policy. Evok, its design and its code belong to us.
      </p>

      <h2>7. Ending</h2>
      <p>
        You can stop at any time by deleting your account in Settings. We may suspend or end your access if you break these terms or to
        protect Evok or other users, and we may discontinue Evok with reasonable notice where we can give it. Sections 4, 8, 9 and 10
        continue after you stop.
      </p>

      <h2>8. No warranty</h2>
      <p>
        Evok is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. To the extent the law allows, we make no promises that it
        will be error-free, uninterrupted or fit for a particular purpose.
      </p>

      <h2>9. Limit of liability</h2>
      <p>
        To the extent the law allows, we are not liable for indirect or consequential losses, or for lost profits, data or opportunities,
        including from a missed, mis-ranked or delayed email. Our total liability for any claim about Evok is limited to the greater of the
        amount you paid us in the 12 months before the claim and ₹1,000. Nothing in these terms limits liability that cannot be limited by
        law.
      </p>

      <h2>10. Law and disputes</h2>
      <p>
        These terms are governed by the laws of {GOVERNING_COUNTRY}, and its courts have jurisdiction over any dispute. Please contact us
        first: most problems can be solved by email. If you live elsewhere, you keep any protections your local consumer law gives you.
      </p>

      <h2>11. Changes</h2>
      <p>
        We may update these terms. We will change the date above and, for important changes, tell you in the app or by email before they
        apply. Continuing to use Evok after that means you accept them.
      </p>

      <h2>12. Contact</h2>
      <p>
        <Contact />
      </p>
    </LegalPage>
  );
}
