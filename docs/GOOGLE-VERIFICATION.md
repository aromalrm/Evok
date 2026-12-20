# Google verification pack

Everything to submit Evok for Google's OAuth verification (M12) and to prepare for the CASA security assessment. Copy the text blocks into Google's forms; replace `yourdomain` with your real domain.

Evok asks for one **restricted** scope, `gmail.modify`, plus `openid`, `email` and `profile`. A restricted scope needs three things from Google:

| Review | What Google checks | Typical length |
|---|---|---|
| Brand verification | Domain ownership, homepage, privacy policy, app name and logo | Days |
| Restricted scope review | Scope justification, demo video, privacy policy, Limited Use | Several weeks; each round of questions adds about 1–2 weeks |
| CASA security assessment | An approved lab tests the app (usually Tier 2) | Starts after Google asks; repeat every 12 months |

Until approval, keep users on the **test user list** (100 at most). They see an "unverified app" warning, which is expected.

## 1. Ready to submit?

| # | Check | Status | Who |
|---|---|---|---|
| 1 | Homepage explains what Evok does with Gmail, and links to Privacy and Terms (not behind sign-in) | ✅ In the app (landing hero, "How it works", Privacy section, footer) | — |
| 2 | Privacy policy: Limited Use sentence, each scope and its use, every processor, retention, deletion | ✅ `/privacy` | — |
| 3 | Privacy policy: no training of generalized AI/ML models on Workspace data | ✅ `/privacy`, added 20 December 2026 | — |
| 4 | Scopes in code = scopes in Cloud Console **Data Access** = scopes on the consent screen in the video | ✅ in code (`web/src/server/google/oauth.ts`); check the Console | You |
| 5 | Domain bought, connected to Vercel, verified in Google Search Console | ⏳ | You |
| 6 | Vercel: `APP_URL=https://yourdomain`, `OPERATOR_NAME`, `SUPPORT_EMAIL` set; `/status` shows no warnings | ⏳ | You |
| 7 | Google OAuth client: redirect URI `https://yourdomain/api/auth/google/callback` | ⏳ | You |
| 8 | Branding (Google Auth Platform → Branding): name `Evok`, logo 120×120, homepage, privacy, terms, authorised domain | ⏳ See `docs/LAUNCH.md` step 7 | You |
| 9 | Each AI provider set to not train on Evok's data: Anthropic (API data is not used for training by default), Voyage AI (check the opt-out in its dashboard), Deepgram (Model Improvement Program off) | ⏳ Confirm in each dashboard | You |
| 10 | A test Gmail account with no private mail, seeded as in section 4 | ⏳ | You |
| 11 | Demo video recorded and uploaded to YouTube as **Unlisted** | ⏳ Section 4 | You |

## 2. App description

Use this wherever the form asks what the app does.

> Evok is an email triage app for Gmail. It ranks the user's inbox by importance and shows one email at a time as a card with a short summary. The user swipes right to mark an email done (Evok archives it in Gmail) or left to handle it later (Evok snoozes it with a "Later" label and returns it to the inbox when due). Evok can draft a reply from points the user types or speaks; the reply is sent only when the user taps Send. Users can also search their recent mail in plain language, get a notification for important new mail, and unsubscribe from newsletters in one tap. Evok never deletes mail and never acts on mail the user did not act on.

## 3. Scope justification

### `gmail.modify` (restricted)

> Evok needs `gmail.modify` for these user-facing features, and only these:
>
> 1. **Read messages and threads** to rank each thread by importance, write a one-line summary, and show the email when the user opens it.
> 2. **Archive (remove the INBOX label)** when the user marks a thread done, and add it back when they undo.
> 3. **Create and apply a "Later" label** when the user snoozes a thread, and remove it and return the thread to the inbox when it is due or the user undoes.
> 4. **Send a reply** from the user's own address, in the same thread, only after the user reviews it and taps Send.
> 5. **Send an unsubscribe email** when the user taps Unsubscribe and the sender supports only a `mailto:` unsubscribe link.
> 6. **Watch the mailbox** (`users.watch` with Cloud Pub/Sub) so new mail appears within a minute without polling.
> 7. **Search** the user's recent mail when they ask a question, using an index built from message text.
>
> No narrower scope covers all of these:
> - `gmail.readonly` and `gmail.metadata` cannot change labels or send.
> - `gmail.labels` can manage labels but cannot read messages or apply labels to them.
> - `gmail.send` can send but cannot read the thread being replied to or change labels.
> - `gmail.compose` can create drafts and send but cannot read the inbox or change labels.
> - `https://mail.google.com/` allows permanent deletion, which Evok does not need, so Evok does not ask for it.
>
> Evok never deletes mail, never sends anything the user did not approve, and never changes mail the user did not act on.

### `openid`, `email`, `profile`

> Used to sign the user in and to show which Google account each connected inbox belongs to.

## 4. Data handling answers

Google may ask these in the form or by email. Each answer matches the privacy policy.

| Question | Answer |
|---|---|
| What Google user data do you access? | Gmail messages and headers from the last 30 days at sign-up, then new mail as it arrives; Gmail labels; the user's name, email address and profile picture. |
| How is it used? | Only for the user-facing features in section 3. Never for advertising, never sold, never used to train generalized AI or ML models. |
| Where is it stored? | A Postgres database (Supabase). Message bodies, summaries, drafts and Google refresh tokens are encrypted with AES-256-GCM, using a key kept outside the database. All traffic uses HTTPS. |
| Who is it shared with? | Service providers that run features the user asked for: Anthropic (ranking, summaries, reply drafts, search answers), Voyage AI (search index and queries), Deepgram (voice recordings, which are not Gmail data), Vercel (hosting), Supabase (database), Google Cloud Pub/Sub (new-mail notices). None may use the data for their own purposes or for training. |
| Do humans read the data? | No, except with the user's explicit permission for support, for security investigations, or when the law requires it. |
| Push notifications? | They show the sender and summary of an important email. They are encrypted end to end (Web Push), so the browser's push service cannot read them. |
| Retention | As long as the account exists. Mail deleted in Gmail is removed at the next sync. Disconnecting an account deletes its data; deleting the Evok account deletes everything and revokes Google access at once. Encrypted database backups expire within the provider's backup period. |
| How can users remove access? | Settings → Disconnect (one account) or Delete account (everything), or at myaccount.google.com/permissions. |

## 5. Demo video

Google most often rejects verification over the video. It must show the **real consent screen** and **every scope in use**, on the **production domain**, in English.

### Before you record
- Use a fresh test Gmail account that holds no private mail. Add it as a test user.
- From another account, send it about 10 emails over a day: 2–3 that need a reply (a meeting question, an invoice), a few updates, and at least one real newsletter that has an Unsubscribe link (sign up to any newsletter with the test address).
- Browser in English, zoom at 125%, bookmarks bar hidden, no other tabs. Open Gmail in a second tab, signed in to the same test account.
- In Google Account → Security → Third-party access, remove Evok if it is already there, so the consent screen appears.
- Record at 1080p. Add captions (YouTube auto-captions are fine; check them).

### Shot list (about 4 minutes)

| # | Time | Screen | Show | Say |
|---|---|---|---|---|
| 1 | 0:00 | `https://yourdomain` | Landing page; scroll to Privacy; click **Privacy** in the footer and back | "This is Evok, an email triage app for Gmail. Here is our privacy policy." |
| 2 | 0:20 | Click **Continue with Google** | Google's consent screen. **Click the address bar** and slowly scroll it so `client_id=` is readable. Show the app name "Evok" and the Gmail permission line. | "This is the OAuth consent screen for client ID … Evok requests read, compose, send and modify access to Gmail." |
| 3 | 0:50 | Click Allow | Import screen, then the card stack | "Evok imports the last 30 days and ranks each thread. This uses the read access." |
| 4 | 1:10 | Open the top card | The full email in the thread view | "Reading a message." |
| 5 | 1:25 | Swipe right (Done) | Switch to the Gmail tab: the thread is gone from the Inbox (in All Mail) | "Done archives the thread in Gmail by removing the Inbox label." |
| 6 | 1:45 | Back in Evok, tap **Undo** | Gmail tab: the thread is back in the Inbox | "Undo adds the Inbox label back." |
| 7 | 2:00 | Swipe another card left, pick a time | Gmail tab: the thread has the **Later** label | "Later creates and applies a Later label; Evok returns the thread to the inbox when it's due." |
| 8 | 2:20 | Open a card that needs a reply → Reply → type points → draft → edit → **Send** | Gmail tab: the reply in **Sent**, in the same thread | "Evok drafts a reply from my points. It is sent from my address only when I tap Send." |
| 9 | 2:55 | Go to the low-priority batch, tap **Unsubscribe** on the newsletter | The confirmation in Evok | "One-tap unsubscribe uses the sender's unsubscribe link, or sends the unsubscribe email it asks for." |
| 10 | 3:15 | **Search** tab, ask "when is the meeting?" | The answer with cited emails | "Search answers from the user's own mail." |
| 11 | 3:35 | Settings | Privacy and Terms links; **Disconnect** and **Delete account** (cancel at the last step) | "Users can disconnect an account or delete everything; both revoke Evok's Google access." |
| 12 | 3:55 | — | End | "Evok never deletes mail and never sends without the user's approval." |

Upload to YouTube as **Unlisted** and paste the link into the form.

## 6. Answering Google's emails

Google writes to the developer contact address. Reply in the same thread, within a few days. Common requests:

| Google says | What to do | Reply |
|---|---|---|
| Homepage does not explain the app's purpose | Check that `https://yourdomain` loads signed out and shows the hero and "How it works" | "The homepage at https://yourdomain explains Evok's purpose in its first section and in 'How it works', and links to the privacy policy in the footer. Please let us know if a specific detail is missing." |
| Privacy policy does not disclose X | Find X in `/privacy`; if missing, ask Claude to add it | "The privacy policy at https://yourdomain/privacy covers this under '<section>'." |
| Demo video does not show the consent screen / client ID / scope use | Re-record the missing shot (section 5) | "We have uploaded a new video that shows <missing part> at <time>: <link>." |
| Request a narrower scope | Point to the "No narrower scope" list in section 3 | "Evok needs to read messages, change labels and send replies in one app. Each narrower scope covers only part of this; see the list above." |
| Domain not verified / not owned | Re-check Search Console with the Google account that owns the project | "The domain is verified in Search Console under the project owner's account." |

## 7. CASA assessment prep

Google asks for this after the scope review starts. Pick a lab from the App Defense Alliance list (https://appdefensealliance.dev/casa) and compare quotes. Evidence for common questions:

| Area | Evidence in the repo |
|---|---|
| Encryption at rest | AES-256-GCM with a random IV per value: `web/src/server/crypto.ts`; key in `ENCRYPTION_KEY` |
| Encryption in transit | HTTPS only; HSTS with preload: `web/src/lib/security-headers.ts` |
| Authentication and sessions | Google sign-in with state check and ID-token verification; signed `HttpOnly` cookie; sign-out ends every session (D53): `web/src/server/session.ts` |
| Authorisation | Every API route is scoped to the signed-in user: `web/src/server/http.ts` |
| Input handling | Email HTML sanitised and shown in a sandboxed frame; no header injection in sent mail; private-address check before unsubscribe requests |
| Rate limiting and abuse | Per-route rate limits and a daily AI budget: `web/src/server/limits.ts` |
| Logging | Email bodies, subjects and tokens are never logged (`CLAUDE.md` rule) |
| Data deletion | Delete account erases all rows and revokes Google access: `/api/account` |
| Dependency and code scanning | CodeQL on every push, Dependabot weekly, `npm audit` in CI: `.github/` |
| Security review | `docs/SECURITY-REVIEW.md` (findings, fixes, accepted risks) |

If the scan flags `'unsafe-inline'` in the CSP, use the explanation in `docs/LAUNCH.md` step 11.
