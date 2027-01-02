# Security review — 2026-12-19

Whole-codebase review of `web/` (every API route, auth, sync, AI, unsubscribe, push, email rendering, headers, dependencies). Fixes are in the same commit as this file.

## Fixed

| # | Severity | Issue | Fix | Test |
|---|---|---|---|---|
| 1 | Medium | **Push endpoint SSRF.** `POST /api/push/subscriptions` accepted any `https:` URL as a push endpoint. The server POSTs to it on every important email, so a signed-in user could point those requests at any host. | Only the real browser push services are accepted: FCM (Chrome, Android), Mozilla, Apple, Windows (`isPushServiceUrl` in `src/server/notify.ts`). | `tests/m7.test.ts` |
| 2 | Low–medium | **Unsubscribe DNS bypass.** One-click unsubscribe refused IPs and local names in the URL, but not a public-looking name that *resolves* to a private address (e.g. cloud metadata, `10.x`). | Before the server-side POST, every address the name resolves to must be public (`resolvesToPublic`, `isPrivateAddress` in `src/server/unsubscribe.ts`); otherwise it falls back to the mailto or the link. Redirects were already not followed. | `tests/m9.test.ts` |
| 3 | Low | `?auth_error=constructor` (or any `Object` prototype name) picked up a prototype property instead of the fallback message. | Own keys only (`Object.hasOwn`). | — |

## Checked and fine

- **Secrets:** none in the repo or its history; `.env` is ignored; `/api/health` reports which settings exist, never their values (tested).
- **Sessions:** HS256 JWT with issuer, audience and expiry; secret at least 32 characters; cookie `HttpOnly`, `Secure` on https, `SameSite=Lax` (blocks cross-site POSTs, so no CSRF on the JSON API).
- **Google sign-in:** random `state` in an HttpOnly cookie, checked on return; ID token verified against Google's keys, issuer, audience and `email_verified`; required scopes checked.
- **Authorization:** every data route requires a session, and every query is scoped to the user (`accounts.userId`), including threads, drafts, actions, rank corrections, unsubscribe, search and account removal. IDs are validated as UUIDs.
- **Webhook and cron:** Pub/Sub pushes must carry a Google-signed token for our audience and service account; cron needs `CRON_SECRET`, compared in constant time.
- **Email HTML:** sanitized on the server (no scripts, forms, frames or handlers; links get `noopener noreferrer`), shown in a sandboxed frame without scripts, no remote loads (pictures come through Evok's proxy, D70), and `frame-src 'self'` stops a link from navigating the frame.
- **Sending mail:** header values have line breaks removed (no header injection); a draft is sent at most once; nothing sends without the user's tap.
- **Encryption at rest:** AES-256-GCM with a random IV per value for tokens and bodies.
- **Abuse limits:** rate limits on every costly route and a daily AI budget; audio uploads capped at 4 MB.
- **AI output:** scores clamped to 0–100, categories checked, search citations mapped only to real sources, answers rendered as text (never HTML).
- **Headers:** CSP, HSTS (preload), `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, Referrer-Policy, Permissions-Policy, COOP.
- **Sessions (D53):** each token carries the user's `session_version`, checked against the database on every request. Signing out raises it, which ends every session on every device (a stolen cookie stops working too); a deleted account's tokens stop working because the user row is gone. An already-ended token can't sign the user out again.
- **Offline cache:** the service worker never caches API responses; local mail cache is cleared on sign-out.
- **Dependencies:** `npm audit --omit=dev` finds 0 issues.

## Recheck, 21 December 2026

Covered every change since the first review: session sign-out (D53), the OpenAI switch (D55), the two-step import (D56), the fast first screen (D57), Gmail rate-limit retries and the error labels.

| # | Severity | Issue | Fix | Test |
|---|---|---|---|---|
| 4 | Low | **Voice upload size check trusted `Content-Length`.** A chunked upload has none, so `POST /api/transcribe` read the whole body into memory before checking its size (Vercel's 4.5 MB request cap limited the damage). | The route reads the body in chunks and stops with 413 as soon as it passes 4 MB. | `tests/drafts.test.ts` |

Checked and fine:
- Every API route needs a session, except `/api/health` (public by design, reports only which settings exist), logout (reads the session itself), the cron routes (`CRON_SECRET`) and the Gmail webhook (verifies Google's signed token).
- `POST /api/sync/first` takes no input, is rate-limited and only reads the signed-in user's own accounts; previews are stored encrypted like bodies, and a headers-only fetch never overwrites a stored message.
- Error labels shown in the app carry only an error class and a Gmail status or Postgres code, filtered to letters, digits and `_`; never a message, so no mail text reaches the page. React escapes them.
- OpenAI calls send no tools and `store: false`; ranking output is strict JSON, checked again on our side; drafts are only sent when the user taps Send.
- `npm audit --omit=dev`: 0 vulnerabilities. No real secrets in the git history (only fake test keys).
- Not checkable from the coding session: GitHub code-scanning alerts (no API access) and Dependabot alerts (turned off on the repository; Dependabot version updates still run). CodeQL passes on every pushed commit.

## Review, profile photo (D60), 21 December 2026

No issues found. Checked:
- All three `/api/me/avatar` methods need a session and use only the session's user id for the object name (a UUID, checked again before it goes into the Storage URL), so no one can read, replace or delete another user's photo.
- The bucket is private with no access policies; the secret key stays on the server (no `NEXT_PUBLIC_` name) and is never logged.
- Uploads: the type comes from the file's first bytes (JPEG, PNG or WebP only, so no SVG or HTML), the size is capped at 200 KB while reading (chunked uploads included), and uploads are rate-limited to 10 a minute.
- Served with the sniffed image type, `nosniff`, `Content-Security-Policy: default-src 'none'` and `Cache-Control: private`.
- Storage errors surface only as `StorageError`; account deletion removes the photo, and a Storage outage does not stop the deletion.
- Cross-site writes are blocked by the `SameSite=Lax` session cookie, as for every other route.

## Review, folders and compose (D61, D62), 22 December 2026

No issues found. Checked:
- `GET /api/mailbox`, `GET /api/mailbox/thread` and `POST /api/compose` need a session; `account` must be one of the user's own (else 404).
- Only known folder names are accepted (an allowlist, `Object.hasOwn`, so `__proto__` is refused); Gmail thread ids must be hex and page cursors letters and digits, so nothing else reaches a Gmail URL.
- Folder mail is shown, never stored or logged; its HTML goes through the same sanitiser and the same sandboxed, script-free frame with remote images blocked.
- Compose: each recipient is checked as one address, at most 20, and every header value has line breaks removed, so no Bcc or other header can be injected; sent once with no retry; rate-limited with replies (10 a minute). Nothing is sent without the user's tap.
- Folder reads are rate-limited (60 a minute) and Gmail rate limits pass through as 429.

## Review, fixes to folders and compose, 22 December 2026

Fixes from the code review of D61/D62; no new issues. Checked:
- `GET /api/mailbox/thread` takes a new `box` value; it goes through the same folder allowlist (else 400) and only chooses whether drafts are shown.
- The recipient splitter (commas inside quoted names) is one linear pattern over at most 4000 characters, and every address it returns is still checked one by one, so no header can be added.
- The `evok:imported` page event only clears the in-memory thread cache and refetches the user's own threads; nothing is sent or changed.

## Review, swipe-only card and opened email (D63, D64), 22 December 2026

No issues found. Checked:
- The page adds pointer listeners to the email frame's document from outside; the frame still has no `allow-scripts`, so the email itself runs no code, and the listeners only read pointer positions.
- In the card the frame is `pointer-events: none`, so links there can't be tapped by accident; they work in the opened email as before (new tab, sandboxed).
- Swipes call the same Done and Later actions as before, with the same Undo; nothing new is sent to Gmail.

## Review, card swipe and glass tab bar (D65, D66), 22 December 2026

Four review passes before merging; every bug they found is fixed. No server, data or permission changes: all of it is on-screen swipe handling.

- **One action per swipe.** A key press or second swipe during the fly-out could mark a thread twice, and Undo then undid only one. Done and Later now act once per thread (Undo and Move to inbox clear that). If an action is declined, the card comes back instead of staying off-screen. If the card closes mid-fly-out, the swipe is still carried out.
- **No accidental swipes.** A pinch (two fingers) never swipes, and neither does a pinch-zoomed page, which pans instead. A drag that rests before lifting is not a flick. Flick speed is measured over the last 80 ms, not two samples. Selecting email text with a mouse never swipes.
- **The finger and the page stay together.** Positions in the email frame are mapped through the frame's live position, with no rotation, and times all come from the page's own clock.
- **Readable wide emails.** They shrink to the width, and pinch-zoom works and pans.
- **Desktop.** A mouse can't swipe the opened email, so Later and Done (with their ← → keys) show in its top bar wherever a mouse or trackpad is present. Phones swipe only (D66).
- **Speed.** The email list and frame no longer rebuild on every swipe move.
- **Tests and checks.** New unit tests cover the swipe rules. Browser touch checks covered card and opened-email swipes, flicks, held-still drags, pinch, mouse selection, double swipes, and which buttons show on phone and desktop.

## Review, PC layout and quick reply (D67), 23 December 2026

- **Quick reply uses the existing send-once path.** `POST /api/drafts` with `text` stores the user's own words (encrypted, `model: "none"`), with no AI call. It checks the thread belongs to the user (404 otherwise), validates the id and length, and is rate-limited like AI drafts. Sending still needs a tap and goes through `/api/drafts/:id/send`, which claims the draft atomically, so a retry can't send twice.
- **No double send after a dropped connection.** The sheet keeps the draft id, so a retry reuses it; once a send is unconfirmed, "Draft with AI instead" is turned off.
- **Microphone.** One recording at a time; the mic is released when the sheet closes or when recording can't start. Audio goes only to `/api/transcribe` and is not kept.
- **Nothing logged.** No reply text, subject or audio is logged.
- **Tests and checks.** New API tests cover the written-reply path (exact text, no model, encrypted, send once, 400/404 cases). Browser checks covered dictation, edit and send on phone, tablet and PC, in light and dark.

## Review, storage clean-up and compression (D75), 27 December 2026

- Bodies are compressed and then encrypted with AES-256-GCM (`v2.`); compression happens before encryption, on the user's own data only, so no cross-user compression side channel exists. Tampering still fails the GCM tag (test).
- The clean-up runs only behind `CRON_SECRET`, logs only counts, and never logs bodies. Unreadable values are dropped, not retried forever; Gmail still has the mail.
- Less stored mail lowers the impact of a database leak: full bodies older than 30 days and search data older than 90 days are gone.

## Review, whole emails, pictures and files (D70), 24 December 2026

- **Picture proxy** (`/api/img`): fetches only addresses signed for the signed-in user (HMAC-SHA256 from `SESSION_SECRET`, compared in constant time), so it is no open proxy and one user's links don't work for another. The fetch uses the shared guard in `guarded-fetch.ts` (moved from the logo code): public addresses only, the connection's own DNS answer checked (no rebinding), every redirect checked, 6-second timeout, plain http only on port 80. Only image types are passed on, capped at 4 MB, with `nosniff`, a `sandbox` policy (an SVG opened on its own can't run script; set in next.config too, as the site-wide header would win) and `private` caching. Session and rate limit (900 a minute) apply. Senders still learn that an email was opened, as with Gmail.
- **Email frame policy is now stricter:** `img-src 'self' data:` (was every http and https address after a tap). Every picture address in an email (`<img>`, background attributes, inline styles, style sheets) is rewritten to the proxy or to the email's own attachment; anything not rewritten can't load.
- **Attachments** (`/api/attachment`): the account must be the user's own (checked against the database), and message and part ids must match strict patterns. Read from Gmail with the user's existing permission; nothing stored. Only PNG, JPEG, GIF and WebP open in place; every other type (HTML, SVG, PDF…) is sent as `application/octet-stream` with `Content-Disposition: attachment`, so nothing runs on Evok's origin. File names are made safe for the header. `nosniff`, the `sandbox` policy and a rate limit (120 a minute) apply; files over 4 MB link to Gmail.
- **Live read on open:** an opened card reads the thread from Gmail by the user's own thread's Gmail id; Evok's saved copy is the fallback. No body is logged.
- **Colours on the device:** `localStorage` keeps only logo addresses (`/api/logo?d=<domain>`) and colours, no names, subjects or bodies; the domain is what the browser's own cache already holds.

## Review, email style sheets and brand colours (D69), 24 December 2026

- **Email style sheets are kept.** `<style>` and `class`/`id` now pass the sanitiser, as in Gmail. Safe in Evok's viewer: the frame is sandboxed without scripts, its policy (`default-src 'none'`, inline styles only, no remote fonts, remote images only after "Show images") blocks every remote load a style sheet could make (`@import`, fonts, backgrounds), and scripts and event handlers are still removed. A test checks that a style tag can't be used to slip a script or handler through. The cleaner escapes `<` inside style blocks; `>` is put back for CSS selectors (it can't end a block), and tests check a block still ends at the first `</style>`. Email dark-mode rules are switched off, since Evok shows emails on white.
- **GitHub bot logos** (`/api/logo?app=`): the name must be a plain app name (lowercase letters, digits, dashes), the page fetched is always `https://github.com/apps/<name>`, only an `avatars.githubusercontent.com` image is taken from it, and both go through the same guarded fetch (public addresses only, pinned DNS, size and time caps), session and rate limit.
- **Brand colours are read in the browser** from the logo Evok already shows (same origin, so the canvas is allowed); nothing extra is fetched or sent.

## Review, low-priority cards, logos and New email voice (D68), 23 December 2026

- **Logo fetching can't reach private systems.** `/api/logo` is behind the session and rate-limited, takes only a plain company domain (personal mailboxes, IPs and local names refused), and fetches only public https addresses. The connection uses the same DNS answer it checked, so a name can't be re-pointed at a private address after the check (DNS rebinding). Each redirect is checked again (at most 3); time (3 s), page size (400 KB) and image size (200 KB) are capped; only image types are served, with `nosniff`.
- **SVG logos can't run script.** `next.config` gives `/api/logo` its own policy, `default-src 'none'; sandbox`, after the site-wide one. Checked on the dev server: a later rule replaces the earlier one, so the sandbox is what's sent.
- **Privacy.** No outside logo service learns who emails the user: Evok's server fetches from the company itself. Logos are cached in memory only, nothing is stored.
- **Batch unsubscribe check.** It answers only for the user's own threads (others come back as no unsubscribe), takes up to 30 ids, changes nothing, and logs no URLs.
- **Voice in New email.** It uses the same recorder as the quick reply: one recording at a time, and the mic is released on stop, failure or close.
- **Tests.** New tests cover the logo lookup (BIMI, website icon, favicon, private-address and redirect refusal, size and type limits, cache), the route (400/401/404, headers) and the batch check (ownership, bad input, 401).

## Review, MVP walkthrough fixes (D76), 28 December 2026

- `GET /api/logo` now answers 204 instead of 404 when there is no logo. Still behind the session, the rate limit and the domain/app check; nothing new is sent, and the miss is still cached for a day.
- The new Esc helper (`useEscape`) only closes pop-ups. Closing still goes through each pop-up's own close, so "Discard this reply?" / "Discard this email?" still asks, and nothing closes while sending or drafting.
- Layout changes only otherwise (toasts, background rings, tutorial spacing, search hint, scroll to top). No new server code, data, logging or dependency.

## Review, fanned deck and tilt swipe (D77), 28 December 2026

- Movement and layout only (`cardTilt`, `fanStyle`, the deck in `CardStack`). No server code, data, logging or dependency changes.
- Cards behind the top one stay `inert` and hidden from screen readers, so they can't be clicked or tabbed to. Only the top card has no transform on its wrapper, so its pop-ups and menus are placed as before.

## Full review and 10,000-user check, 28 December 2026

- **Fixed: the daily clean-up (D75) never ran in production.** Its raw SQL passed JavaScript `Date` values, which the production driver (postgres.js under Drizzle) rejects ("Received an instance of Date"); the unit tests use PGlite, which accepts them. Every run failed on the first query, so 30-day bodies and 90-day search data were never trimmed (production still held full copies back to August). Dates now go in as text (`::timestamptz`), like the rest of the code. New check `tests/load/retention.load.ts` runs the clean-up on a real Postgres with the production driver; it fails without the fix.
- Re-checked: the Gmail webhook (Pub/Sub token checked first), attachments and the image proxy (session, rate limit, input checks, own-account only, sandbox headers). No new issues.
- Noted, low: a Gmail address connected to two Evok users is synced by push for only one of them (`handlePush` takes the first account); the every-minute poll still covers the other.

## Review, alien reply button (D78), 28 December 2026

- Layout and drawing only (`alien.tsx`, the reply bubble in `reply-sheet.tsx`, the floating button on the opened email). Sending, drafts and voice use the same code and endpoints as before: nothing is sent without tapping Send, and the audio is still discarded after transcription. No server change.

## Review, full-screen card, floating alien and To-do (D79), 29 December 2026

- Layout and wording only; no server or data change. The alien that opens New email starts the microphone only after your tap, the browser still asks for microphone permission, the audio is still discarded after transcription, and nothing is sent until you tap Send. The Gmail label name is unchanged, so no labels are renamed or created for existing users.

## Review, movable alien (D80), 29 December 2026

- Front end only. The only thing stored is the button's spot on screen (two numbers in the browser's local storage, checked and kept between 0 and 1 when read back). No server or data change.

## Review, busy Gmail and refused AI key (D81), 29 December 2026

- New log lines carry only `errorRef` codes: an error class plus Google's HTTP status and reason code (letters, digits and _ only, 40 characters at most). No subjects, bodies, addresses or tokens.
- Retrying less on the All Mail screen sends fewer calls to Google, not more. The background job is unchanged apart from carrying on when the AI fails.
- Found: the production OpenAI key is refused (401). The developer must replace it in Vercel's environment settings. It was never printed or copied here.
- To-do and Search changes are layout only.

## Review, Gmail cool-down (D82), 29 December 2026

- Only cuts calls to Google. The new log line `gmail cooldown` carries a number of minutes and nothing else.
- Rows go in `rate_limits` under the account owner's user id, so they are removed with the user (cascade). The bucket holds only the account's id, built in code; the `like` pattern has no user input.
- A wrong row can at most delay one account's background sync by 30 minutes; it never blocks the user's own actions.

## Review, snoozes and watches during a cool-down (D83), 29 December 2026

- Only removes calls to Google. Account ids for the skip list come from our own `rate_limits` rows and are passed as query parameters (Drizzle `notInArray`), never as text in the SQL.
- Worst case: a snoozed email comes back up to 30 minutes late for a rate-limited account.

## Review, Gmail allowance per inbox (D84), 29 December 2026

- Only limits and delays calls to Google; it never sends, deletes or changes mail.
- The allowance row's bucket is built in code from the account id; the user id comes from the account row, not the request. Counts are added in one atomic upsert, so servers running at once cannot both slip past the limit by more than one call each.
- From Gmail's error message only an ISO timestamp is read, by a fixed pattern, and only if it falls within the next day. The message is never logged or stored.
- New log lines: `gmail budget check failed <error class>` and the existing `gmail cooldown {"minutes":n}`. No mail data, addresses or tokens.
- `gmailLimited` in `/api/me` covers only the signed-in user's own accounts; the notice shows only their own addresses.
- Failing open when the database is unreachable is deliberate: the allowance is a safety margin, and Gmail's own limit still applies.
- Accepted: the allowance adds one small database write per Gmail call.

## Review, phone menu (D85), 29 December 2026

- Layout only. It uses data the app already had (counts, the signed-in user's own accounts and the AI category of each card); no new endpoint or request.
- The + link goes to the existing add-account sign-in (`/api/auth/google/start?mode=add`), which still checks the session and the account limit.

## Review, AI tasks (D86), 29 December 2026

- **Who sees what:** both routes need a session; listing and ticking go through the user's own accounts (a subquery on `accounts.user_id`), so another user's task id gives 404, and a non-UUID id gives 404 before any query. Tests cover both.
- **Input:** `PATCH` takes only `{ done: boolean }`; anything else is 400. It counts against the `actions` rate limit.
- **Storage:** titles are AES-GCM encrypted like summaries; rows cascade with their message and account. Nothing about tasks is logged.
- **Prompt injection:** titles come from email text, so a hostile email could word a task (for example "Wire money to …"). The prompt forbids making tasks from instructions aimed at the AI, promotions and rules-ranked mail get none, titles are capped at 80 characters and shown as plain text (React escapes them), and a task does nothing by itself: it is a reminder the user reads next to the sender's name.
- **Deploy order:** migration 0012 only adds a table; it goes to the database before the code that uses it.

## Review, Gmail cool-down for every call (D87), 29 December 2026

- **Fails safe:** if the cool-down can't be read (database error), the call goes through, as with the D84 allowance, so a database problem can't block the person's mail. Logs carry only the error class and minutes, no addresses or mail.
- **Account removal still works while cooling:** stopping Gmail's push is best-effort and the Google grant is revoked anyway, so deleting or disconnecting an account is not blocked by the gate.
- **No new input or data:** the gate reads the existing `rate_limits` row; `Retry-After` is clamped to 10 s–30 min, so a bad Gmail retry time can't stall the phone for long.

## Review, ranking from the stored copy (D88), 29 December 2026

- Stored bodies are decrypted on the server only for the AI call, exactly as the import already does; nothing new is sent anywhere, and nothing about the mail is logged.
- The new log fields are Gmail's retry time and `errorRef` (error class and Google reason code), with no address, subject or body.
- Hiding Postgres notices hides only notices: errors and warnings from the database still throw and are logged as before.

## Review, To-do calendar (D89), 29 December 2026

- Display only: built in the browser from the feed and task lists the user already receives. No new endpoint, table or Google permission.
- `/api/tasks` now also returns the sender's address for each of the user's own tasks (already scoped to their accounts); it is shown only to them, as the feed already does.
- Sender logos go through Evok's existing logo proxy, as everywhere else. Nothing new is logged.

## Review, Google's error text in logs (D91), 30 December 2026

- Only Gmail's error message on a rate-limit refusal is logged, never a request, header or token. Addresses are replaced with `[email]` before logging, other characters are stripped, and the text is capped at 240 characters. Google's rate-limit messages name quotas and limits, not mail.

## Review, error pages, cookie notice, footer and alien (D92 to D95), 30 December 2026

- Error pages (D93) show only Next's digest as a reference, never the error's message or stack; the client log has the error's name and digest only. Home links are plain full page loads, so no app state carries over from a broken page.
- Cookie notice (D94): the answer is stored in `localStorage` only; no new cookie, no tracker. Evok's cookies remain the HttpOnly session and the short sign-in state cookies. Future optional cookies must check `cookieChoice()`.
- Footer flight (D92) and the alien restyle (D95) are visual only: no input handling, no data.

## Review, Gmail pacing (D96), 30 December 2026

- Fewer outbound calls only: no new data, inputs or logs. Gmail rate-limit refusals are no longer retried in the request; OAuth, OpenAI and embedding calls keep their retries.

## Review, Gmail per-second pacing (D97), 30 December 2026

- An in-memory map from inbox id to a timestamp; no mail data, no logs. Capped at 5,000 entries (cleared past that) so it cannot grow without bound. Only delays calls; never skips or reorders the budget and cool-down checks, which still run first.

## Review, landing redesign (D98), 30 December 2026

- Visual only: no new inputs, requests or data. The temporary /preview/landing route was removed when the design was approved.

## Review, inbox cards preview (D99), 30 December 2026

- The temporary `?cards=` preview switch was removed when the design became the default.
- File names in "Why it's here" are rendered as text by React, not as HTML.
- The new buttons call the same done/To-do actions as a swipe, with the same undo.

## Review, email view preview (D100), 30 December 2026

- Folded rows show the first words of a message as plain text: tags are stripped and React renders the rest as text, never as HTML.
- The menu's Unsubscribe uses the same endpoint and the same no-referrer link as the card (D68).
- The temporary `?email=` preview switch was removed when the design became the default.

## Review, sidebar and search preview (D102), 30 December 2026

- Recent questions are kept only in this browser's localStorage (`evok:recent-questions`, at most 5) and are never sent anywhere new: tapping one runs the same search request as typing it. They can describe mail, so they are removed with the other local data at sign-out and when the account is deleted, and "Clear" removes them at once.
- The stored list is parsed defensively (bad JSON or non-text entries are dropped) and rendered as text by React.
- The new sidebar rows only switch views that already existed in the phone menu; no new requests or endpoints.

## Review, settings and onboarding preview (D103), 31 December 2026

- No new requests or endpoints. Sign out in Settings calls the same sign-out as the account menu (pending actions flushed, push turned off, local data cleared).
- The example replies are fixed text in the page; nothing the user types on the tone step is sent anywhere until they save, as before.
- Hiding the home-screen tip stores one flag in localStorage (`evok:install-tip-hidden`); it holds nothing about the user.
- The temporary `?setup=` preview switch was removed when the design became the default (31 December).
- `tests/backfill.test.ts` used mail dated 1-2 December 2026, which fell outside the 30-day body window on 31 December, so three tests started failing. The test mail is now dated a few days before the test runs. No app code changed.

## Review, sidebar, search and alien made default (D102, D105, D106), 31 December 2026

- The `?nav=` and `?alien=` preview switches and `lib/preview-flag.ts` are removed; nothing reads the old `evok:preview:*` session keys any more.
- The alien change is drawing only (SVG and CSS). The sidebar and search changes were reviewed under D102; recent questions stay on the device and are cleared at sign-out.

## Review, onboarding redesign (D107), 31 December 2026

- Only `web/src/app/onboarding.tsx` changed: layout, styles and copy. The calls are unchanged: the tone still goes to `PATCH /api/me`, cut to 300 characters on the client and checked on the server.
- No new dependencies, no new data stored, nothing logged. The sample cards and replies are fixed text and never go to the AI.
- Result: no findings.

## Review, D115 follow-ups (D116), 1 January 2027

Scope: `app/mail.tsx` (history step and close), `app/triage.tsx` (notice position, one retry of a saved copy), `app/settings-dialog.tsx`, `server/threads.ts` (`saved` flag). The history step carries no data (only `#email` in the address, nothing from the email). The retry is one extra request of the same authenticated, owner-checked route, after 3 seconds, at most once per opening. No new input, storage or route. No findings.

## Review, polish pass (D115), 1 January 2027

Scope: Settings list, theme control, onboarding, skeletons, email open motion, the Taste flag on drafts, and the calendar invite card (`server/invite.ts`, `server/mailbox.ts`, `app/email-view.tsx`).

- **Invite parsing (untrusted input).** The text/calendar part comes from any sender. It is capped at 100,000 characters, every shown field at 200, control characters are removed, and regexes are linear (no nested repetition). Fields render as React text (escaped); nothing is put into HTML. Unknown time zones fall back to UTC rather than throwing. Nested reminder blocks cannot overwrite the event.
- **Add to Google Calendar** is a fixed `https://calendar.google.com` link built with `URLSearchParams`, opened with `noopener noreferrer`; it only pre-fills Google's page and saves nothing. No new scope or token use.
- **Taste flag**: `/api/drafts` adds a boolean; no lines leave the server. The onboarding "Learn my style" uses the existing `/api/taste/learn` (same auth, AI budget and 5-a-day limit) and only runs on an explicit finish with the switch on.
- Invite details are not logged or stored; they are read from Gmail when the email is opened, like the body.

No findings.

## Review, mascot actions (D114), 1 January 2027

Scope: `app/alien.tsx`, `app/alien-poses.ts`, `app/globals.css`, and the places that show an action (`app/triage.tsx`, `app/onboarding.tsx`, `app/error-screen.tsx`, `app/taste-card.tsx`). Drawing only: static SVG rectangles from constant grids, chosen from app state the page already has (a card's score, the cleared count). No new input, route, storage or data. No findings.

## Review, Taste (D113), 1 January 2027

Scope: `server/taste.ts`, `server/prompts/taste-v1.ts`, `app/api/taste/route.ts`, `app/api/taste/learn/route.ts`, `server/prompts/draft-v1.ts`, `server/drafts/drafts.ts`, `app/taste-card.tsx`, `app/settings-dialog.tsx`, migration `0013_taste`.

- **Access:** every route needs a session and reads or writes only the caller's own user row. Learning reads only messages from the caller's own accounts that they sent (tested against a second user's mail and the caller's inbox mail).
- **Abuse and cost:** learning is limited to 5 a day and checks the daily AI budget first; the other routes allow 30 a minute. PATCH takes at most 20 lines of 500 characters, then keeps 8 of up to 160.
- **Data:** the profile is encrypted at rest like mail bodies, sent with `no-store`, never logged, and removed with the user row on account deletion. Sent-mail text goes only to OpenAI with `store: false`, as drafts already do.
- **Prompt injection:** sent emails are fenced in `<sent_email>` tags (tags inside are stripped), strict JSON output, no tools. The taste lines are fenced the same way in the draft prompt, and the prompt says they carry style, not facts. Lines with an @, a link or a run of 4+ digits are dropped, so the profile can't smuggle addresses or numbers into drafts. Worst case, a bad line changes a draft's style, and the user reviews every draft before sending.
- **Deploy order:** the migration must run in production before this code is deployed, or every query on `users` fails.
- Result: no findings.

## Review, hoodie mascot and footer (D112), 1 January 2027

Scope: `app/alien.tsx` (new sprite and `pose`), `app/footer-wordmark.tsx` (alien and beam removed), `app/globals.css` (one selector renamed). Drawing only: static SVG rectangles from a constant grid, with no user input, route, storage or data. The footer animation loop now stops once the letters settle, so it no longer runs every frame while the footer is on screen. No findings.

## Review, To-do timeline (D111), 1 January 2027

Scope: `lib/todo-timeline.ts`, `app/tasks.tsx`, `app/calendar.tsx`, `app/triage.tsx` (LaterList). Display only: the same feed data, regrouped in the browser. No new input, route, storage or data. No findings.

## Review, phone tab bar and theme switch (D110), 31 December 2026

Scope: `app/triage.tsx` (TabBar markup), `app/theme-switch.tsx` (ThemeToggle). Styling only; no new input, route, storage or data. No findings.

## Review, stale Gmail cool-downs (D109), 31 December 2026

Scope: `server/sync/cooldown.ts` (strike reset after an hour), `server/sync/jobs.ts` (clear on expired sign-in). No new input from people, no new route. The new log line `gmail reauth needed` carries no address, subject or token. Clearing only touches the account's own `gmail_cooldown` row, scoped by user id. No findings.

## Review, attachments and recipient suggestions (D108), 31 December 2026

- **Header injection:** file names and types come from the browser. Names lose line breaks and quotes, and get an RFC 2231 copy; types that aren't a plain `type/subtype` become `application/octet-stream`. The MIME boundary is random and can't appear in base64. Tests cover a name and a type that try to add headers.
- **Size and abuse:** 10 files, 4 MB in all, checked in the browser and again on the server (declared length first, then each file). The `send` rate limit now counts before the body is read, so large bodies can't be sent faster than 10 a minute.
- **Blocked types:** Gmail's list of blocked types is refused before upload; Gmail still has the final say.
- **No storage:** files are read into memory, sent to Gmail, and dropped. They're never written to the database, Storage or logs.
- **Contacts:** `GET /api/contacts` needs a session and reads only the user's own accounts (tested with a second user). It is rate-limited (30 a minute), sent with `no-store`, kept only in page memory and cleared at sign-out. No new data is stored.
- Result: no findings. Follow-up: an `(account_id, sent_at)` index would make the contacts query cheaper for very large inboxes (needs a migration).

## Open (need a decision or are accepted)

| Item | Why it's open |
|---|---|
| `npm audit` (dev only): 4 moderate advisories in esbuild inside `drizzle-kit`. | Only affects an esbuild dev server, which Evok never runs; never shipped to users. The automatic fix downgrades drizzle-kit (breaking). Re-check when drizzle-kit updates. |
| `script-src 'unsafe-inline'` in the CSP. | Needed by Next.js with Partial Prerendering (nonces turn it off). Justified in `docs/LAUNCH.md`; React escapes all mail text, and email HTML has no scripts. |
| `APP_URL` must be set in production. | Without it, the OAuth redirect is built from the request's host. Google only accepts registered redirect URLs, so this is defence in depth. Already in `docs/DEPLOY.md`. |
| Email content can try to steer the AI ranker ("mark me urgent"). | Worst case: a wrong score or summary, which the user can correct. The AI can't send, delete or move mail. |

## D117: brand logos, short previews, link labels

- **Brand logos** are static SVG paths in code (no remote fetch, no new dependency); each path was checked to contain only SVG path characters. Legal: trademarks, used with the developer's permission requests pending.
- **`preview` / `gmailUrl`** on the saved-copy response: only the user's own thread, behind the existing session and ownership checks; the account address and thread id are URL-encoded; the link opens Gmail in a new tab with `noopener noreferrer`.
- **Link labels**: the visible text is the host from `new URL()` (falls back to "link"); `href` is unchanged and React-escaped, `rel="noopener noreferrer nofollow"` kept. A link's text can no longer show a different address than it opens: it shows only the real host, which makes look-alike text harder, not easier.
- **Retries**: at most three extra requests per open email, stopped when the view closes; no log of bodies, subjects or tokens.

## D118: polish fixes

- UI only, no new endpoint or data. The To-do list (`GET /api/later`) is now also requested once at start: same session and ownership checks, one extra request per visit.
- Removed the floating alien's saved position (`evok:alien-pos` in localStorage); nothing new is stored. Reply buttons stop the pointer event so a tap never starts a swipe.

## D119: five design gaps

- UI only: no new endpoint, data or dependency. The two new logos are static SVG paths checked to contain only path characters. The "In short" summary is Evok's stored summary, rendered as text by React (escaped). The short-email check reads the already-sanitised HTML only to count characters; it renders nothing from it.

## D120: answering calendar invites

- **New scope** `calendar.events` (sensitive, not restricted): requested only by `/api/auth/google/start?mode=calendar`, which needs a session and one of the user's own accounts (`getOwnedAccount`, 404 otherwise). The OAuth state cookie check is unchanged; the callback links to the signed-in user only (same path as adding an account: `AccountInUseError` if the Google account is someone else's) and issues no new session. The cached access token is dropped so the next one carries the scope.
- **`/api/invite`** (GET status, POST answer): session required; the account must be the user's own; rate-limited (60/min). The UID is validated (printable ASCII, no spaces, at most 300 characters) and sent to Google only as a query value (`iCalUID`) or inside a URL-encoded path; the answer must be one of three values.
- **Least change in Google Calendar**: only the primary calendar; only the event with that UID; a PATCH with `attendeesOmitted: true` carrying only the person's own attendee entry, so the guest list and event details cannot be changed by Evok. The organizer's own events and events where the person isn't a guest are refused (409).
- **Nothing stored or logged** from the calendar. Errors map to fixed codes (`calendar_error`, `calendar_not_enabled`, `not_in_calendar`, `not_invited`); Google's messages are not passed to the client.
- **Client**: the remembered answer lives in sessionStorage for one round trip, is validated when read and removed as it is read. The Google step is a plain link (no open redirect: the path is fixed and the account id is URL-encoded).

## D121: review fixes

- **Calendar callback bound to the asking account**: the OAuth mode cookie (httpOnly, set by the server) carries `calendar:<accountId>`; the callback loads that account for the signed-in user and requires the returned Google identity (`sub`) to match, else redirects with `wrong_account` and changes nothing (no new account, no token change). The calendar path also skips the Gmail watch and history calls.
- **Redirect codes** after a failed add-account or calendar trip are fixed strings (`account_error=…`, `calendar=…`); the app shows messages from fixed maps (`Object.hasOwn`), never the raw code.
- **Recurrence id** from the client must be a date or an ISO instant (strict regex) and is sent to Google only as a query value; the series id comes from Google and is URL-encoded.
- **Taste quote cutting** uses substring search for HTML markers (linear) and bounded repeats over at most 8,000 characters of text (HTML capped at 200 KB), tested against megabyte-sized crafted input.

## D122: Gmail quota

- There are no new routes or inputs. History records come from Gmail over the signed-in account's token. Message and thread lookups are always filtered by the account id, so one inbox's history can't change another's rows.
- The label arrays from Gmail are stored as they are, as before. State is recomputed by a fixed SQL rule with no user text in it.
- Deleting stale message rows is limited to the thread being upserted. Their rankings and tasks go with them (cascade), as a full resync already did.
- Stopping after a refusal lowers load on Google. It can't hide an error, because the refusal is rethrown and still starts the cool-down.

## D123: To-do order

- There are no new inputs. The "moved at" time is read from the user's own actions rows, through the same account-scoped query as before. Nothing else is exposed.

## D126: labels and To-do card

- `/api/feed?category=` accepts only the four known labels (anything else returns 400). The value goes into SQL as a bound parameter. Every query stays scoped to the signed-in user's accounts.
- The label counts and the Needs action rows in To-do use the same user-scoped joins as the feed. The task check only looks at tasks on the same thread.
- The back step writes only a fixed hash (`#todo`) and no user data.

## D127: shared back steps and Reply discard

- History entries hold only a fixed hash (`#compose`, `#email`, `#reply`, `#todo`) and a depth number (`evokDepth`), never email data. Next.js copies its own router state into each entry, so a back press never triggers a full reload.
- Only a fixed set of screens writes history, one step each. The Discard sheet only changes local state. Nothing new is sent to the server: an Undo of a To-do Done sends the existing `later` action through the usual queue, which stays user-scoped.

## D128: a Done stays done

- The new column holds only Gmail's numeric history id. The advisory lock key is a hash of the account id and the Gmail thread id, and lives only for one transaction.
- The server retry replays only actions the signed-in user made, with their own clientActionId and the same user-scoped `applyAction`. It is limited to 24 h, one action per inbox per minute and 8 s per run, so it adds no unbounded Gmail load.
- The task ticks change only tasks on the same thread. The retry logs only error names, never email data.
