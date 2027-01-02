import type { Metadata } from "next";
import { Contact, LegalPage, Operator } from "../legal-page";
import { GOVERNING_COUNTRY } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy policy · Evok",
  description: "What Evok reads from Gmail, what it stores, who processes it, and how to delete it.",
};

const GOOGLE_POLICY = "https://developers.google.com/terms/api-services-user-data-policy";

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        Evok is an email triage app for Gmail, run by <strong><Operator /></strong> (&ldquo;we&rdquo;), based in {GOVERNING_COUNTRY}. This
        policy explains what Evok reads from your Google account, what it keeps, who helps process it, and how you remove it. Questions,
        requests and complaints: <Contact />.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>Evok reads your Gmail only to rank it, summarise it, list the tasks it asks of you, search it and help you reply. It does nothing else with it.</li>
        <li>We never sell your data, never use it for advertising, and never use it to train AI models.</li>
        <li>Nobody reads your email, unless you ask us to for support, or the law or a security investigation requires it.</li>
        <li>Email bodies, summaries, tasks, drafts and your Google sign-in token are encrypted in our database.</li>
        <li>Deleting your account in Settings erases your data from our database and revokes Evok&apos;s access to Google.</li>
      </ul>

      <h2>Google user data</h2>
      <p>
        Evok&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
        <a href={GOOGLE_POLICY}>Google API Services User Data Policy</a>, including the Limited Use requirements.
      </p>
      <p>
        Evok does not use data received from Google Workspace APIs, including Gmail, to develop, improve or train generalized or
        non-personalized AI or machine-learning models, and does not let its service providers do so. Your corrections to the ranking only
        tune your own ranking.
      </p>
      <h3>What Evok asks Google for</h3>
      <ul>
        <li>
          <strong>Your name, email address and profile</strong> (scopes <code>openid</code>, <code>email</code>, <code>profile</code>): to
          sign you in and show which account you are using.
        </li>
        <li>
          <strong>Read, compose, send and modify your Gmail</strong> (scope <code>gmail.modify</code>). Evok uses it to:
          <ul>
            <li>read your messages and their headers, so it can rank, summarise and search them;</li>
            <li>change labels when you act: Done removes the Inbox label (archive), Later applies a &ldquo;Later&rdquo; label and puts the email back in your inbox when it is due, Undo reverses both;</li>
            <li>send a reply only after you approve its text, and, when you tap Unsubscribe, the unsubscribe email the sender asks for;</li>
            <li>receive notice of new mail, so your inbox stays current.</li>
          </ul>
          Evok never deletes your email, never sends anything you did not approve, and never changes mail you did not act on.
        </li>
        <li>
          <strong>Your calendar events, only if you answer an invite in Evok</strong> (scope <code>calendar.events</code>). Google asks
          for it the first time you tap Yes, Maybe or No on an invite, never at sign-in. Evok uses it only to find that invite in your
          Google Calendar and set your own answer; Google then tells the organizer. Evok does not read your other events, does not create or delete events,
          changes nothing but your answer, and stores nothing from your calendar.
        </li>
      </ul>

      <h2>What we store</h2>
      <ul>
        <li><strong>Account:</strong> your name, email address, each connected Gmail address, your settings (reply tone, notification level), your profile photo if you upload one, and your Google refresh token (encrypted).</li>
        <li><strong>Email you received or sent</strong> in the last 30 days when you join, then new mail as it arrives: sender, recipients, subject, dates and Gmail labels; the message bodies are encrypted (AES-256-GCM).</li>
        <li><strong>What Evok works out:</strong> a priority score, category, due date and an encrypted one-line summary per thread; up to 3 encrypted tasks per email (such as &ldquo;Sign the contract&rdquo;), with their due dates and whether you ticked them; your corrections to the ranking; counts of how often you reply to or dismiss each sender.</li>
        <li><strong>Search index:</strong> a word index and numeric &ldquo;embeddings&rdquo; computed from message text, used only to answer your own searches.</li>
        <li><strong>Replies:</strong> the points you dictated or typed and the draft (encrypted). Voice recordings are turned into text and not kept.</li>
        <li><strong>Devices:</strong> browser push-notification addresses, if you turn notifications on.</li>
        <li><strong>Usage counters:</strong> how many AI requests and seconds of audio you used each day, to enforce limits. These contain no email content.</li>
      </ul>
      <p>
        When you open a Gmail folder in Evok (All Mail, Sent, Drafts and the others), Evok reads it from Gmail to show it to you and does not
        store it. Emails you write in Evok are sent through Gmail only when you tap Send, and Evok does not keep a copy.
      </p>
      <p>
        On your device, Evok keeps a copy of your current cards and any actions waiting to sync, so it works offline. Signing out clears it.
      </p>
      <p>We do not use advertising or analytics trackers. The only cookie is the one that keeps you signed in.</p>

      <h2>Who processes your data</h2>
      <p>
        We use these service providers, under their business terms, only to run the features below. None of them is allowed to use your
        data for its own purposes, including training AI models; where a provider offers a setting to exclude data from training, Evok
        uses it.
      </p>
      <ul>
        <li><strong>Google</strong> (Gmail API, Cloud Pub/Sub): your mail, and notices of new mail.</li>
        <li><strong>Vercel</strong>: hosts the app and runs its server code.</li>
        <li><strong>Supabase</strong>: the database where the data above is stored, and file storage for your profile photo.</li>
        <li>
          <strong>OpenAI</strong>: receives message text to rank and summarise it, build the search index, draft replies you request and
          answer your searches, and your voice recording to turn it into text. OpenAI does not use this data to train its models, and Evok asks
          it not to store responses; OpenAI may keep requests for a limited time to detect abuse.
        </li>
      </ul>
      <p>
        These providers may process data outside {GOVERNING_COUNTRY}, including in the United States. We share data with anyone else only
        if the law requires it, to protect people&apos;s safety or Evok&apos;s security, or as part of a sale or merger of Evok, in which
        case this policy continues to apply.
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>
          <strong>Full email bodies:</strong> 30 days. After that Evok keeps only a short text preview (up to 400 characters, encrypted) for
          the inbox card; opening the email reads it from Gmail.
        </li>
        <li><strong>Search index:</strong> 90 days, so search covers your last 90 days of mail.</li>
        <li>Everything else (senders, subjects, dates, labels, rankings, summaries): as long as your account exists. Email you delete in Gmail is removed from Evok at the next sync.</li>
        <li><strong>Disconnect an account</strong> (Settings) and its mail, rankings, drafts and search index are deleted.</li>
        <li><strong>Delete your account</strong> (Settings) and everything above, your profile photo included, is deleted at once and Evok&apos;s Google access is revoked. Copies in our database provider&apos;s encrypted backups expire within the provider&apos;s backup period.</li>
        <li>You can also remove Evok&apos;s access at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</li>
      </ul>

      <h2>Security</h2>
      <p>
        All traffic uses HTTPS. Message bodies, summaries, drafts and Google tokens are encrypted at rest with a key kept separate from the
        database. Access to production systems is limited to us. If a breach affects your data, we will tell you and the authorities as the
        law requires.
      </p>

      <h2>Your rights</h2>
      <p>
        Under India&apos;s Digital Personal Data Protection Act, 2023, and, where they apply to you, the GDPR and similar laws, you can ask
        to see, correct or erase your personal data, withdraw consent (by deleting your account or revoking access), and nominate someone to
        act for you. Write to <Contact />; we reply within 30 days. This address is also our grievance contact. If you are not satisfied, you
        may complain to the Data Protection Board of India or your local data protection authority.
      </p>

      <h2>Children</h2>
      <p>Evok is for people aged 18 and over. We do not knowingly process the data of children.</p>

      <h2>Changes</h2>
      <p>
        If we change this policy, we will update the date above and, for important changes, tell you in the app or by email before they take
        effect.
      </p>
    </LegalPage>
  );
}
