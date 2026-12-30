# Evok — AI email client PRD

Dec 13, 2026 · Aromal

> Working name in the original draft was `mailstack`; the product is now **Evok**.
> See [Decisions log](#decisions-log) at the end for changes made after this draft.

## How to use this with Claude Code

Build one milestone at a time, and do not start the next until the current one passes its checks.

For each milestone: `Implement Milestone N from docs/PRD.md. Write tests, run them, and show me how to verify it.`

### Rules for Claude Code

- Work on one milestone at a time; commit after each passing check.
- Write tests for sync, ranking and every API endpoint.
- Never commit secrets; keep them in `.env` and maintain `.env.example`.
- Never send, delete or archive real mail in tests; mock Gmail.
- The developer uses Windows with CMD: give all commands in CMD syntax.
- Check current library docs before adding a dependency.
- Ask before changing the stack or data model.

## Overview and scope

The product is an email client for Gmail that lets a user clear their inbox by swiping through AI-ranked cards and replying by voice. It takes its idea from Avec but uses its own name, design and code.

**Target user:** a busy professional who gets many emails and triages mostly on the phone.

**MVP success targets** (proposed; adjust as needed):

- Triage 50 emails in under 3 minutes.
- At least 8 of the top 10 ranked emails are ones the user agrees matter.
- A voice draft is ready within 6 seconds of the user finishing speaking.
- At least half of AI drafts are sent with only small edits.

| In MVP | Later | Not planned |
|---|---|---|
| Gmail, one account | Multiple accounts | Own mail server |
| Swipe triage and undo | Mac app | Team inboxes |
| AI ranking and summaries | Push notifications | Auto-sending without approval |
| Voice and text drafts | Ask-your-inbox search | Calendar features |
| Web app first, then iOS and Android | Outlook, unsubscribe | |

## Features and acceptance criteria

Seven features make up the product; F1 to F5 are the MVP.

| ID | Feature | Behaviour | Done when |
|---|---|---|---|
| F1 | Sign in and sync | Google sign-in; import the last 7 days of inbox mail so the app opens fast, then days 8–30 in the background (D56), then keep it current | New mail appears within 60 s; re-running sync creates no duplicates |
| F2 | Card stack | One thread per card: sender, subject, 2-line summary, urgency, due date; tap to read the thread | Cards open with no spinner when cached; HTML mail renders safely |
| F3 | Swipe actions | Right = Done (archive). Left = Later (pick a time). Undo for 5 s. Clear all low priority in one action | Gmail matches the app; offline swipes sync on reconnect |
| F4 | AI priority | Each thread gets category, score 0–100, summary, due date, needs-reply flag | Results are stored once per message; user can correct a ranking |
| F5 | Voice and text reply | Hold to talk or type points; AI writes a draft; user edits and taps Send | Nothing sends without a tap; reply stays in the same thread |
| F6 | Ask your inbox | Natural-language question returns an answer with source emails | Every claim links to a message; says so when nothing is found |
| F7 | Notifications | Push only for high-score mail, with summary and suggested action | User can set the threshold or turn it off |

**Screens:** sign in, card stack (home), thread view, draft composer, Later list, search, settings (voice tone, notifications, delete account).

**States every screen must handle:** loading, empty ("inbox clear"), offline, expired Google login, and failed AI call (show the raw email).

## Architecture and tech stack

Original draft: one API server (FastAPI) and one background worker (Celery + Redis) share a Postgres database; mobile app in Expo. **Superseded for the web phase — see Decisions log D1.**

| Layer | Choice (web phase) |
|---|---|
| Web | Next.js (App Router), TypeScript, Tailwind, deployed on Vercel |
| Backend | Next.js Route Handlers on Vercel, Drizzle ORM and migrations |
| Jobs | Gmail Pub/Sub push to a webhook; Vercel Cron for snooze, watch renewal and safety resync |
| Data | Supabase Postgres with pgvector |
| AI | OpenAI (D55): GPT-6 Luna (ranking), GPT-6.2 Sol (drafts, search answers), `gpt-transcribe` (speech), `text-embedding-3-small` at 1,024 dimensions (search) |
| Quality | Vitest, Playwright, Sentry, GitHub Actions |
| Mobile | No native app: the same web app, mobile-first and installable to the home screen (PWA, D41) |

## Data model and API

Gmail stays the source of truth; Postgres holds a working copy plus AI results.

| Table | Key fields |
|---|---|
| `users` | id, email, name, tone_preference, created_at, avatar_updated_at (D60; the photo itself is in Supabase Storage) |
| `accounts` | id, user_id, google_sub, refresh_token_enc, history_id, watch_expires_at, backfill_completed_at |
| `threads` | id, account_id, gmail_thread_id (unique per account), subject, last_message_at, state (inbox, done, later), snooze_until |
| `messages` | id, account_id, thread_id, gmail_message_id (unique per account), from, to, cc, sent_at, body_text_enc, body_html_enc, search_tsv, labels, is_sent_by_user |
| `annotations` | message_id, category, score, user_score_override, summary, due_date, needs_reply, model, prompt_version |
| `sender_stats` | account_id, sender_email, replied_count, dismissed_count, updated_at |
| `embeddings` | message_id, chunk_index, vector(1024) |
| `actions` | id, thread_id, type, client_action_id (unique), status, created_at |
| `drafts` | id, thread_id, input_text, output_text, final_text, status |

All endpoints require a session except health and the Gmail webhook. Paths are under `/api`.

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Server and database status |
| `GET /api/auth/google/start` | Web: redirect to Google consent (state cookie) |
| `GET /api/auth/google/callback` | Web: exchange code, create user/account, set session cookie |
| `POST /api/auth/logout` | Clear the session |
| `GET /api/me` | Signed-in user and backfill status |
| `PATCH /api/me` | Set the voice/tone preference used for drafts, and the notification threshold (`notifyThreshold`: 50–100, or `null` for off) |
| `GET` / `PUT` / `DELETE /api/me/avatar` | The signed-in user's profile photo (D60): read it, upload one (JPEG, PNG or WebP, up to 200 KB), or remove it |
| `GET /api/mailbox` | One page of a Gmail folder (`box`: all, starred, important, sent, drafts, spam, trash; optional `account`, `cursor`), read live (D61) |
| `GET /api/mailbox/thread` | A folder thread in full (`id`, optional `account`), read live (D61) |
| `POST /api/compose` | Send a new email: `{ to, cc?, subject, body, accountId? }` (D61) |
| `POST /api/sync/first` | The first screen (D57): the newest 25 inbox threads, headers and Gmail previews only, ranked by the rules; the app opens the inbox when it answers |
| `POST /api/sync/backfill` | Import one page of the 7-day quick import; client passes the cursor back until done (days 8–30 load in the tick, D56) |
| `POST /api/auth/google` | Exchange Google auth code, return session |
| `POST /api/webhooks/gmail` | Pub/Sub push; verify the signed token |
| `GET /api/feed?cursor=` | Ranked inbox threads |
| `GET /api/threads/{id}` | Full thread (bodies decrypted, HTML sanitised) |
| `GET /api/later` | Snoozed threads, soonest first |
| `POST /api/actions` | done, later, undo; idempotent by client_action_id |
| `POST /api/actions/bulk` | Clear low priority: mark up to 100 listed threads done; idempotent per batch |
| `POST /api/threads/{id}/rank` | Correct a thread's ranking (`{score: 0–100}`, or `null` to clear) |
| `POST /api/transcribe` | Audio to text |
| `POST /api/drafts` | Generate a draft from points and thread |
| `POST /api/drafts/{id}/send` | Send the user's approved text |
| `POST /api/search` | Question to answer with sources |
| `POST /api/push/subscriptions` | Save this browser's push subscription |
| `DELETE /api/push/subscriptions` | Forget this browser (notifications off, sign out) |
| `GET /api/cron/tick` | Every minute (cron secret): restore due snoozes, renew expiring watches, poll history for every account |
| `GET /api/cron/renew-watch` | Daily (cron secret): renew all Gmail watches |
| `DELETE /api/account` | Revoke Google access and erase data (body `{ "confirm": "delete" }`) |

## Sync and AI pipelines

The sync job must be safe to run twice on the same event.

### Gmail sync

1. On sign-in, call `users.watch`, save `historyId`, then import the last 7 days (in batches, so no request exceeds the function time limit); the app opens when that is done. The every-minute tick then imports days 8–30, one page per run, with no progress screen (D56).
2. On each Pub/Sub event, call `history.list` from the saved `historyId`, upsert changes and advance it.
3. Renew `watch` daily; Gmail requires renewal at least every 7 days.
4. If `historyId` is too old (404), run a full resync. Poll `history.list` (cron) if no event arrives for a while.
5. Retry 429 and 5xx errors with exponential backoff.

**Actions:** Done removes the `INBOX` label. Later removes `INBOX`, adds a `Later` label and stores `snooze_until`; a scheduled job restores it.

### Ranking

1. Rules run first: newsletter headers and known bulk senders get a low score with no AI call.
2. Otherwise call `gpt-6-luna` and validate the JSON:
   `{"category": "action | reply | fyi | promo", "score": 0, "summary": "", "due_date": null, "needs_reply": false}`
3. Adjust the score using sender history: how often the user replies to or dismisses them.
4. A thread's score is the annotation of its newest message (or the user's override).

### Drafting

1. OpenAI (`gpt-transcribe`) transcribes the audio.
2. Fetch the thread and up to 5 of the user's sent emails, preferring the same recipient.
3. `gpt-6.2-sol` writes the draft. It must not invent facts, dates or commitments.

### Search

Combine Postgres full-text and pgvector results, filtered by user. Send the top matches to `gpt-6.2-sol` and require message IDs as citations.

Keep prompts in versioned files under `web/src/server/prompts`. Build a test set of 50 labelled fake emails and run it whenever a prompt changes.

## Security, privacy and performance

Email is both private and untrusted, so the model never acts on its own.

- Request only `openid`, `email`, `profile` and `gmail.modify`.
- Encrypt refresh tokens and message bodies at rest; keep keys outside the database.
- Filter every query by user; test that one user cannot read another's data.
- Treat email content as data in prompts. The model gets no tools that send, archive or delete.
- Sanitise HTML mail and disable scripts; pictures load through Evok, never straight from the sender (D70).
- Never log bodies, subjects or tokens. Discard audio after transcription.
- Use AI providers only under terms that do not train on user mail.
- Account deletion removes all data and revokes Google access.

**Before public launch:** `gmail.modify` is a restricted scope. Apps that handle such data through a server need Google verification and an annual security assessment. Until then, use test users only; in testing mode, expect to sign in again every 7 days.

| Target | Value |
|---|---|
| Cached app open | under 1 s |
| Swipe response | instant (update the screen before the server) |
| Feed API, 95th percentile | under 400 ms |
| New mail to ranked card | under 60 s |
| AI cost | log tokens per user per day; set a daily cap |

## Build milestones

Build in this order; each milestone ends with something you can check (web phase: checks run in the browser on the Vercel deployment).

| # | Build | Check before moving on |
|---|---|---|
| M0 | Repo (`web`, `docs`), CI, health endpoint, Supabase connection, Vercel deploy | The Vercel URL shows "Server OK" from Supabase |
| M1 | Google sign-in, encrypted tokens, 30-day backfill | Your real inbox lists in the app |
| M2 | Card stack, thread view, done, later, undo, offline queue | Swipes show correctly in Gmail |
| M3 | Pub/Sub incremental sync, snooze job, watch renewal | New mail arrives within 60 s |
| M4 | Rules and AI ranking, summaries, eval set | 8 of top 10 feel right |
| M5 | Voice and text drafting, send in thread | Send a reply to yourself by voice |
| M6 | Error states, rate limits, cost cap, account deletion | A second test user works end to end |
| M7 | Search and push notifications | Answers cite real emails |

Next milestones (D39):

| # | Build | Check before moving on |
|---|---|---|
| M8 | Go live: deployment guide (`docs/DEPLOY.md`), Vercel + Supabase + Google Cloud set up, every-minute tick on Cloud Scheduler | M0–M7 checks pass on the Vercel URL with your real inbox |
| M9 | Low-priority batch at the end of the stack with one-tap unsubscribe (`List-Unsubscribe`, RFC 8058 one-click) | Unsubscribe from a real newsletter in one tap |
| M10 | Multiple Gmail accounts in one view; reply from the right address | Two inboxes in one stack, each reply sent from its own account |
| M11 | Phone polish for the installable web app: real-device pass on iPhone and Android (swipe feel, safe areas, keyboard over the composer, push from the home-screen app), offline shell in the service worker | Triage and voice reply on a phone from the home-screen app |
| M12 | Public launch prep: privacy policy, terms, landing page, Google verification and CASA paperwork | Google verification submitted |

Mac and Outlook come after M12.

## Setup

Create these accounts and keys before M1.

- [ ] Node.js LTS and Git
- [ ] Vercel account, linked to the GitHub repo
- [ ] Google Cloud project: Gmail API, Pub/Sub, OAuth consent screen, test users
- [ ] Supabase project with `pgvector` enabled
- [ ] API key: OpenAI (D55)

## Open questions

- [x] What is the product's real name? **Evok.**
- [x] Is this a portfolio project or a public product? **A public product, launched as a private beta first** (up to 100 Google test users) until Google verification and the CASA assessment are funded (D39).
- [x] Which platform matters first? **Web only.** No native app; on phones the web app is mobile-first and installs to the home screen (D41).
- [x] What monthly budget is there for AI and hosting? **Under $20/month** during the beta: free tiers, Haiku for ranking, a tight daily AI cap per user (D39).

## Decisions log

| # | Date | Decision |
|---|---|---|
| D1 | 2026-12-13 | Build the web app first on Vercel. Stack: Next.js full-stack (Route Handlers) instead of FastAPI + Celery; Drizzle instead of SQLAlchemy/Alembic; Pub/Sub push + Vercel Cron instead of a worker. Mobile (Expo) follows and calls the same API. |
| D2 | 2026-12-13 | Product name: Evok. |
| D3 | 2026-12-13 | Search vs. encryption: store a `search_tsv` index built from body text alongside encrypted bodies (leaks word-level content to the DB; accepted). |
| D4 | 2026-12-13 | Add `annotations.user_score_override` for ranking corrections. |
| D5 | 2026-12-13 | Add `sender_stats` table for sender-history score adjustment. |
| D6 | 2026-12-13 | A thread's ranking comes from its newest message's annotation. |
| D7 | 2026-12-13 | Add `messages.account_id` so `gmail_message_id` can be unique per account. |
| D9 | 2026-12-13 | Add `accounts.backfill_completed_at`; the backfill runs one page per request, driven by the client, so no request exceeds Vercel's time limit. |
| D10 | 2026-12-13 | Sessions are signed JWTs (HS256, 30 days) in an httpOnly cookie on web; the same token works as a Bearer header for mobile later. |
| D11 | 2026-12-13 | Row-level security is enabled on every table with no policies, so Supabase's public Data API can read nothing; only the server (table owner) has access. |
| D12 | 2026-12-13 | Undo works by holding each swipe in a browser outbox (localStorage) for 5 s before it is sent; undo inside the window never touches Gmail. The same outbox keeps offline swipes and retries them with backoff, in order per thread. `POST /api/actions` still accepts `undo` (used by "Move to inbox" and late undos). |
| D13 | 2026-12-13 | "Later" uses a Gmail label named `Later` (an existing one is reused). Re-syncs keep a snoozed thread in Later even though Gmail shows it without INBOX. |
| D14 | 2026-12-13 | Email HTML is sanitised on the server and shown in a sandboxed iframe (no scripts) whose CSP blocks remote images and fonts until the user taps "Show images". *(Changed by D70: pictures show straight away, loaded through Evok.)* |
| D15 | 2026-12-13 | "Clear all low priority" (`/actions/bulk`) moves to M4, since it needs scores. |
| D16 | 2026-12-13 | No worker on Vercel: the Pub/Sub push handler runs the incremental sync inside the request and always acks; an every-minute tick (Cloud Scheduler, or Vercel Pro cron) restores snoozes, renews watches and polls `history.list`, so mail arrives even if a push is missed. `vercel.json` only holds the daily watch renewal (Hobby allows daily crons). |
| D17 | 2026-12-13 | Pub/Sub push requests are verified by their Google-signed OIDC token: issuer, audience (`APP_URL/api/webhooks/gmail`) and the subscription's service-account email. |
| D18 | 2026-12-13 | A 404 on `history.list` resets `history_id` and clears `backfill_completed_at`, so the app re-runs the 30-day import on next open. |
| D19 | 2026-12-13 | The app refreshes the first feed page every 15 s and on focus; new threads slot in behind the current card. |
| D20 | 2026-12-14 | Ranking rules (no AI call): the user's own last message, Gmail Promotions/Social, `List-Unsubscribe`/`List-Id`, `Precedence: bulk/list`, `Auto-Submitted`, and no-reply style senders. Only a thread's newest message is ranked; a model refusal or invalid JSON stores a neutral 50 so it is not retried; API errors are retried by the tick. |
| D21 | 2026-12-14 | `annotations.summary_enc` (not `summary`): summaries are email content, so they are encrypted like bodies. Annotations also store `created_at`. |
| D22 | 2026-12-14 | `sender_stats` is recomputed from messages and actions whenever a sender is ranked (replied = threads the user answered; dismissed = threads marked done without a reply), so sync stays safe to run twice. Adjustment: `round(15 × (replied − dismissed) / max(replied + dismissed, 3))`, at most ±15. |
| D23 | 2026-12-14 | Feed order: effective score (override, else score, else 50 if unranked), then newest. "Low priority" means a score below 30. A correction is stored on the newest message, so a new reply in the thread is ranked afresh. |
| D24 | 2026-12-14 | The eval set lives in `web/eval/rank-set.json`; `npm run eval:rank` runs it against the real model (manual, needs `ANTHROPIC_API_KEY`); `npm test` checks the set and the rules offline. The daily AI cost cap stays in M6. |
| D25 | 2026-12-14 | `drafts` stores `input_text_enc`, `output_text_enc`, `final_text_enc` (encrypted, as email content), plus `model`, `prompt_version`, `sent_gmail_message_id`, `created_at`, `sent_at`. Status is `draft → sending → sent`: a send claims the draft first, so a double tap or retry sends once (second attempt gets 409). |
| D26 | 2026-12-14 | Gmail `messages.send` is never retried automatically (a lost response may still have sent the mail); on error the draft returns to `draft` and the user can tap Send again. Replies are plain text, To = Reply-To or From, `Re:` subject, `In-Reply-To`/`References` set, sent with the Gmail `threadId`; header values are stripped of line breaks. |
| D27 | 2026-12-14 | Speech: the browser records with MediaRecorder; `/api/transcribe` forwards the audio to Deepgram (`nova-3`, `mip_opt_out=true`) and keeps nothing. Limit 4 MB (Vercel's request limit is 4.5 MB). |
| D28 | 2026-12-14 | Drafts use `claude-sonnet-5-5` with server-side refusal fallback (`fallbacks: "default"`), no tools; a refusal or cut-off draft returns 422 and nothing is stored. "Mark done after sending" (on by default) archives through the normal undoable outbox. |
| D29 | 2026-12-14 | New table `ai_usage` (user_id, UTC day, kind rank/draft/transcribe, calls, input/output tokens, audio seconds; counts only, no content). Daily cap per user from env: `AI_DAILY_TOKEN_CAP` (default 1,000,000 tokens, ranking + drafts) and `AI_DAILY_AUDIO_SECONDS` (default 1800). Over the cap, new mail stays unranked (rules still apply) and is ranked by the tick after midnight UTC; drafts and transcription return 429 `ai_cap_reached` with Retry-After. |
| D30 | 2026-12-14 | New table `rate_limits` (user_id, bucket, window_start, count): a fixed one-minute window per user and route, updated in one atomic upsert. Limits per minute: actions 300, bulk 10, backfill 60, rank correction 60, drafts 10, send 10, transcribe 20, account deletion 5. Over the limit: 429 `rate_limited` with Retry-After. Reads (feed, thread, later) are not limited, to keep the feed fast. The outbox retries 429s with backoff; other screens show a toast. |
| D31 | 2026-12-14 | Account deletion needs a typed confirmation. It stops Gmail push and revokes the refresh token first, best effort: if Google cannot be reached the data is still erased and the user is told to remove access at myaccount.google.com/permissions. Then the `users` row is deleted and every table cascades from it, and the session cookie is cleared. A session that outlives its user gets 401. |
| D32 | 2026-12-14 | Search index: `messages.search_tsv` (English config) is written with each message; a tick indexer fills it for older rows and embeds messages with Voyage `voyage-4` at 1024 dimensions, up to 3 chunks of about 2,000 characters each, 100 messages per account per minute. Extra fields beyond the PRD: `messages.indexed_at`, plus `embeddings.account_id` and `embeddings.model`. Vector search is an exact cosine scan of one account's rows (no HNSW index; fine at test-user scale). |
| D33 | 2026-12-14 | Ask your inbox: the question's words (OR) and its embedding each give 20 candidates for this account only, merged by reciprocal rank fusion (k = 60). The top 8 go to `claude-sonnet-5-5` as fenced data (no tools, structured output `{found, answer}`), which must cite `[S1]`-style ids. The server drops citations to emails it did not send. An answer with no valid citation is shown as "not found", so every claim links to a message. No match means no model call. Counts against the daily AI cap; embedding tokens are logged (`embed`) but not capped. |
| D34 | 2026-12-14 | Notifications are Web Push (VAPID keys, `web-push` library, a service worker at `/sw.js`). New table `push_subscriptions` (one row per browser) and `users.notify_threshold` (null = off; the app offers 80/70/60). A push goes out when a new message gets its AI rank at or above the threshold and arrived under 2 h ago, from the webhook or the tick, never from the 30-day import; each message is ranked once, so it notifies once. Payload: sender, summary, suggested action, due date. Tapping opens `/?thread=<id>`. Subscriptions the push service reports gone (404/410) are deleted; signing out unsubscribes the browser. |
| D35 | 2026-12-14 | A Settings sheet (header) holds notifications, reply tone and Delete account, per the PRD's screen list. |
| D8 | 2026-12-13 | Database: Supabase for deployed environments; any Postgres 16 with pgvector for local dev. Runtime uses the transaction pooler; migrations use the session pooler. |
| D36 | 2026-12-16 | Web UI redesign ("paper and ink", see `docs/design/README.md`) and a first-run onboarding flow (gesture tutorial, optional tone). No API or data-model change; the tutorial flag lives in localStorage. |
| D37 | 2026-12-16 | Restyle the web UI in black, white and cherry red (`#d2042d`) with Tinder-inspired patterns: dark profile-style cards, pill tags, round action buttons, rotated stamps; Montserrat + Figtree. Supersedes D36's palette and fonts. |
| D38 | 2026-12-16 | Later list is grouped: Overdue, Due today, Follow up (user sent the last message and has waited 2+ business days), Due this week, No due date. Feed items gain an optional `lastFromYou` flag computed from `messages.is_sent_by_user`; no schema change. |
| D39 | 2026-12-16 | Interview answers: Evok is a public product, launched first as a private beta (Google test users, up to 100) to stay under $20/month; Google verification and CASA come in M12. Order: go live (M8), unsubscribe (M9), multiple accounts (M10), mobile (M11, now the installable web app per D41). Approved data-model change for M10: `accounts.email`. |
| D40 | 2026-12-16 | M8 go-live support: `docs/DEPLOY.md` (CMD steps; Cloud Scheduler runs the every-minute tick) and a setup checklist on `/status`. `GET /api/health` now includes `config`: per setting, presence and format only (ok / missing / invalid / off), never a value; HTTP status still depends only on the database. |
| D41 | 2026-12-17 | Plan change: no native mobile app (Expo dropped). Evok is a web app only, built mobile-first so that on a phone it looks and feels like an app: installable (web manifest, home-screen icon, full screen, iOS web-app metadata), bottom tab bar on phones, safe-area padding, bottom sheets, a haptic tick on swipe, and an "Add to home screen" card in Settings (required for push on iPhone). No API or data-model change. Supersedes the Expo parts of D1 and the M11 row. |
| D42 | 2026-12-17 | M10 multiple Gmail accounts: new column `accounts.email` (approved in D39; existing rows copied from `users.email`). Up to 3 accounts per user in the beta. Settings > "Add another Gmail account" runs Google sign-in with `prompt=consent select_account` and links the account to the signed-in user (an account already linked to another user is refused). One stack and one search across all accounts; cards show which inbox when more than one is connected; drafts and replies use the thread's own account address; Gmail push matches `accounts.email`. `DELETE /api/accounts/:id` disconnects one account (stops push, revokes its Google grant, deletes its data), never the last one. `users.email` stays the primary address and moves to the next account if the primary is disconnected. |
| D43 | 2026-12-17 | M9 unsubscribe without a schema change: the `List-Unsubscribe` / `List-Unsubscribe-Post` headers are read from Gmail (metadata only) when the low-priority list asks, not stored. Order: RFC 8058 one-click (server POSTs `List-Unsubscribe=One-Click`; public https hosts only, no IPs, local names, credentials or odd ports; 10 s timeout; no redirects followed), then mailto (sent from the thread's account), then a plain link the app opens. The thread is then marked done through the normal undoable action. When the stack reaches the low-priority pile it becomes one list with Unsubscribe per sender and "Clear all"; "Review them one by one" shows the cards. URLs and addresses are never logged. |
| D44 | 2026-12-17 | M11 phone polish: the service worker (registered in production on every load, not only for push) caches the app shell and hashed assets so the home-screen app opens offline and shows the locally cached cards; `/api/*` is never cached. Reply and Settings sheets lift above the iPhone keyboard (`visualViewport`); Android resizes (`interactive-widget=resizes-content`). On iPhone outside the home-screen app, Settings explains that notifications need it installed. Real-device checklist: `docs/PHONE-TEST.md`. |
| D45 | 2026-12-18 | M12 public launch prep, no data-model change. Operator: an individual developer in India (DPDP Act 2023; Indian law and courts in the terms). `/privacy` and `/terms` (static pages, Google Limited Use sentence, processors listed, 18+); operator name and support address come from `OPERATOR_NAME` and `SUPPORT_EMAIL`. Signed-out visitors to `/` see the landing page (how it works, your data, policy links) rendered on the server. Security headers on every response (CSP, HSTS, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, Permissions-Policy with microphone for self only). `/status` gains a "Public launch" step (operator, support email, custom domain). Google verification and CASA steps: `docs/LAUNCH.md`. |
| D46 | 2026-12-18 | Launch hardening, no new service or data-model change. The Gmail webhook answers Pub/Sub at once and syncs after the response (`after()`, best-effort; the every-minute poll catches anything missed). The tick runs accounts 5 at a time, stops starting new ones after 40 s, rotates the start each minute so no account always waits, and answers 500 when an account failed or waited, so a Google Cloud log alert can email the developer; `evok_alert` log lines carry only error names and counts. Backups and alert setup: `docs/DEPLOY.md` step 8. Nonce CSP not adopted: it is incompatible with partial prerendering (`cacheComponents`); `'unsafe-inline'` stays, with the justification in `docs/LAUNCH.md`. A real job queue (for example Vercel Queues) and error tracking (for example Sentry) wait for the developer's approval. |
| D47 | 2026-12-19 | Light and dark mode switch: System / Light / Dark in Settings (and the signed-out footer). Kept per device in localStorage (`evok:theme`), not in the account, so no data-model change. An inline script in `<head>` sets `<html data-theme>` before the first paint; Tailwind's `dark:` variant follows it, and the browser bar colour follows the choice. Without JavaScript the device setting applies. Email HTML stays on white. |
| D48 | 2026-12-19 | New landing page modelled on the structure and feel of getstanley.ai (research in `docs/research/stanley/`), with Evok's own words, mock-ups and colours: floating pill nav (How it works, Privacy, FAQ, theme button, Log in, Get started), hero with the highlighted phrase and a phone showing the card stack, how-it-works tiles, an "already sorted" board, summary and voice-reply panels, privacy promise cards in place of testimonials (no invented quotes), an FAQ, a closing panel and a giant wordmark footer. Light and dark. The expired-sign-in screen keeps the short layout. A new logo from the developer will replace the wordmark. |
| D49 | 2026-12-19 | New wordmark from the developer's pixel-logo reference: "Evok" in square pixel blocks (2 blocks thick, stepped corners), cherry `#d2042d`, no icon and no dot. Drawn as one crisp SVG path (27 x 8 grid) replacing the old "evok." text wordmark everywhere. The app icon and browser-tab icon are unchanged for now. |
| D50 | 2026-12-19 | App icon uses the pixel wordmark: cherry "Evok" blocks centred on white. Home-screen icons (192, 512) are a white rounded square; the maskable icon (512) and Apple touch icon (180) are full-bleed white so Android and iOS cut their own shape, with the word inside the safe zone. Browser tab: `icon.svg` on a 32 x 32 grid so each block is one pixel at 32 px, plus `favicon.ico` (32, 48, 64). Replaces the cherry check-mark icon. Preview: `docs/design/app-icon.png`. |
| D51 | 2026-12-19 | Onboarding after sign-in (importing, both practice swipes, tone) and the reconnect screen restyled to match the landing page: cherry halo, floating pill bar with step dots, centred headline with a highlighted word, white panels, ink buttons, light and dark. Practice card keeps the dark inbox-card look and gains tappable ← / ✓ buttons, so it can be finished without dragging. Same steps, copy and data as before. |
| D52 | 2026-12-19 | Inbox restyled in the landing page style: cherry halo background, floating pill header and phone tab bar, white panels for Today, Up next, Later groups, messages and answers, landing headings with a highlighted word. Swipe cards switch from black to white like the landing phone (developer's choice), near-black in dark mode; the onboarding practice card matches. Done is a solid cherry button. No change to gestures, keys, data or API. |
| D53 | 2026-12-19 | Sign out ends every session on every device. New column `users.session_version` (integer, default 0); the session token carries it and every request checks it still matches. Sign-out adds 1, so all earlier tokens, including a copied or stolen cookie, stop working; signing in again issues a token with the new number. Deleting the account removes the user row, so its tokens stop working. Tokens from before this change count as version 0, so the deploy signs nobody out. Needs migration `0008_session_version`. |
| D54 | 2026-12-20 | The every-minute tick runs from Supabase (pg_cron + pg_net) instead of Google Cloud Scheduler, because Cloud Scheduler needs an active Google billing account (developer's choice). Job `evok-tick` calls `APP_URL/api/cron/tick` with `CRON_SECRET`, which is read at run time from Supabase Vault (`evok_cron_secret`) and never stored in the job; with no secret in Vault the job does nothing. A daily job keeps 7 days of run history. Cloud Scheduler or Vercel Pro cron remain alternatives (D16). Setup SQL: `docs/DEPLOY.md` step 2e. |
| D55 | 2026-12-20 | One AI provider: OpenAI replaces Anthropic (ranking, drafts, search answers), Deepgram (speech) and Voyage AI (embeddings), developer's choice. One key, `OPENAI_API_KEY`. Models: `gpt-6-luna` for ranking (runs on every email, fast and low cost), `gpt-6.2-sol` for drafts and search answers, `gpt-transcribe` for hold-to-talk, `text-embedding-3-small` at 1,024 dimensions, so the search index keeps its size (no data-model change). Calls use the HTTP API directly (no SDK), with no tools, strict JSON where the output is structured, and `store: false`. Search compares only vectors from the current embedding model. Dictation apps (Wispr Flow and phone keyboards) type into the reply box with no integration; Granola is meeting notes, not dictation. Privacy policy lists OpenAI as the only AI processor. |
| D56 | 2026-12-20 | Two-step import, developer's choice: sign-in imports the last 7 days (`in:inbox newer_than:7d`) and the inbox opens as soon as that is done; the every-minute tick then imports days 8–30 (`newer_than:30d older_than:7d`), one page of 20 threads per run, quietly, and its threads are ranked by the tick's usual catch-up (10 a minute, no push alerts since they are old). New `accounts` columns `deep_backfill_cursor` (text) and `deep_backfill_completed_at` (timestamptz); a full resync clears both. A thread that fails to load is skipped instead of failing its page, and the import page stops calling the AI after 25 s, leaving the rest to the tick. Functions run in Vercel region `bom1` (Mumbai), next to the Supabase database (ap-south-1): from the default US region each query crossed the world and import pages ran past the 60 s limit. Needs migration `0009_deep_backfill`. Gmail's per-user rate limit (403 `rateLimitExceeded`) is retried with backoff like a 429; the import fetches 3 threads at a time (5 went over the limit); if Gmail still refuses, the page returns 429 `gmail_rate_limited` and the app waits and retries it. Unexpected errors show a safe error label on the error screen (error class and Gmail or Postgres code, never the message). |
| D57 | 2026-12-20 | Inbox opens within seconds of sign-in, developer's choice: `POST /api/sync/first` fetches the newest 25 inbox threads with `format=metadata` (headers and Gmail's preview, no bodies, no AI) and the app shows them at once, sorted by the rules score or newest first. The full 7-day import (bodies, AI ranks) then runs from the open app in the background with no progress screen; if the app closes first, it resumes on the next open. A headers-only fetch skips threads already stored and never overwrites a stored message; Gmail's preview stands in as the text body until the full message replaces it, and a later update without a body never erases one. The tick ranks up to 20 pending threads a minute, 4 at a time (was 10, one at a time). The inbox refreshes every 15 s, so AI scores and summaries appear as they land. No data-model change. |
| D58 | 2026-12-21 | Inbox card redesigned in a Tinder-like style, developer's choice: a full-bleed card with a coloured cover (cherry for high priority, otherwise a deep gradient picked from the sender's address so each sender keeps its colour), the sender's initials as the portrait, one bar per message in the thread, and name, subject, badges and summary in white on a dark fade at the bottom, with an open button. The round buttons are Undo · Later · Done · Reply (Undo lights up while a swipe can be undone). Gestures, shortcuts and data are unchanged. Evok's own colours and type; no Tinder assets. |
| D59 | 2026-12-21 | Later is instant, developer's choice: the Later button, a left swipe and the ← key move the thread straight to the Later list with no time picker. It has no return time (`snooze_until` null), so it stays in Later until the user moves it back; the auto-return job only restores threads with a time. `POST /api/actions` accepts `later` without `snoozeUntil`; a dated snooze still works for API clients. No data-model change. |
| D60 | 2026-12-21 | Profile photo, developer's choice (approved stack and data-model change): Settings > Profile photo uploads a picture shown in the round account circle; without one the circle keeps the initial. The browser crops it to a square and shrinks it to 256 × 256 (dropping EXIF data such as location) before upload. It is stored in a private Supabase Storage bucket `avatars`, one object per user named by user id, reached only by the server with `SUPABASE_SECRET_KEY`; the browser gets it from `GET /api/me/avatar` behind the session, so each user sees only their own. The server accepts only JPEG, PNG or WebP, checked from the bytes (no SVG), up to 200 KB, 10 uploads a minute. New column `users.avatar_updated_at` (null = no photo; versions the photo URL). Account deletion removes the photo too, best effort. Without `SUPABASE_URL` and `SUPABASE_SECRET_KEY` the feature is hidden. |
| D61 | 2026-12-22 | Folders and compose, developer's choice: a Mail tab lists Gmail's own folders (All Mail, Starred, Important, Sent, Drafts, Spam, Trash), read live from Gmail with `GET /api/mailbox` (headers and previews, 20 a page) and `GET /api/mailbox/thread` (the whole thread). Folder mail is shown, not stored, and folders have no Done/Later actions. Compose (`POST /api/compose`) sends a new plain-text email, exactly as written, from the chosen account when the user taps Send: up to 20 recipients in To and Cc, each checked as an address, no line breaks in headers. An opened email shows every message in full, exactly as sent; the summary appears only on the card. Wide HTML emails are scaled down to fit the screen. Same `gmail.modify` scope; no data-model change. |
| D62 | 2026-12-22 | Phone layout like a native app, developer's choice: a flat top bar (Evok, profile photo), a flat bottom tab bar with five equal tabs (Inbox, Later, Mail, Search, New), icon over label, the current one in bold. The inbox card fills the screen between the two bars; its cover shows the sender, subject and summary, and scrolling down inside the card shows the full email. The Later, Done, Undo and Reply buttons float on the card. Sideways drags swipe; vertical drags scroll. Desktop keeps the pill header with a Compose button. No data-model change. |
| D63 | 2026-12-22 | Swipe-only inbox card, the developer's choice: no round buttons on the card (phones and desktop); swipe right for Done, left for Later, as a dating app's profile does. Undo stays in the toast after a swipe; Reply is in the opened email. Inside the card, an HTML email lets touches through so a swipe or scroll works anywhere on it; its links open from the opened email. Keyboard shortcuts stay on desktop. |
| D64 | 2026-12-22 | Opened email without the bottom bar, the developer's choice: no Reply/Later/Done buttons at the bottom; swipe the opened email right for Done or left for Later, anywhere on it, including over an HTML email (its links still work). Reply is a button in the flat top bar beside Back. Folder emails (D61) have no swipe. |
| D65 | 2026-12-22 | Inbox card and bottom bar polish, the developer's choice: the email inside the card fills it edge to edge with no frame of its own and never slides sideways (only up and down); a short quick flick counts as a swipe. The phone tab bar floats above the page as a frosted-glass pill with the current tab on a soft highlight, and new rounded line icons. Evok's own icons and colours. |
| D66 | 2026-12-22 | Desktop only: where a mouse or trackpad is present, the opened email shows Later and Done (with their ← → keys) in its top bar, because a mouse can't swipe. Phones and tablets stay swipe-only (D63, D64). A pinch-zoomed email pans instead of swiping. |
| D67 | 2026-12-23 | The developer's choices. **PC layout:** a sidebar (Compose, Inbox, Later, Mail, Search, today's progress, account) and one big card in the middle; icons only on tablets. Phones keep the floating tab bar. **PC onboarding:** split screen, the words and the three setup steps on the left, the practice card or tone box on the right; phones unchanged. **Swiping in the app shows no words or colour**, the card just moves; the landing page demo keeps its labels. **Quick reply:** a reply button on every card (a mic icon on phones) opens a sheet to type or tap the mic and talk. Speech becomes the user's exact words (filler words dropped), editable, sent only on Send, once, through the existing send path (`POST /api/drafts` with `text`, no AI). "Draft with AI instead" opens the existing AI composer with what was typed. No data model change. |
| D68 | 2026-12-23 | The developer's choices. **Low priority as cards:** when only low-priority mail is left, it keeps coming as the same big swipe card (the separate "The rest" list is gone); "Clear low" stays at the top, and any card whose email offers it shows an **Unsubscribe** button. **Faster unsubscribe:** the app asks which cards offer unsubscribe in one request (`POST /api/unsubscribe`, up to 30 threads, Gmail asked in parallel) as soon as the cards are near the top. **Company logos:** senders from companies show their logo (BIMI brand logo, else the website's icon), fetched by Evok's server through `GET /api/logo`, never a third-party logo service; people and personal mailboxes keep initials; no new Google permission. **New email:** a hold-to-talk mic at the bottom right (tap to start and stop also works) writes what you say into the message. No data model change. |
| D69 | 2026-12-24 | **Whole email, like Gmail:** the email's own style sheet and classes are kept (Gmail does too), so newsletters use their phone layout and hide their preview line; the fit to the screen measures both edges (content centred wider than the screen used to lose its left side), sizes to the widest block, refits when the frame changes width, and long code lines wrap. **Brand-coloured cards:** a company card's cover takes the colour of its logo (read in the browser from the logo Evok already shows): a yellow tile gives yellow, a red mark gives red, a white tile stays white, a black mark goes dark; light colours get dark text. People keep the usual colours. **Bots' own logos:** GitHub sends a bot's comments as "vercel[bot]" <notifications@github.com>; those now show the bot's app logo from its GitHub app page (Vercel, Cursor, CodeRabbit…), `GET /api/logo?app=`; people and GitHub itself keep GitHub's logo. No data model change. |
| D70 | 2026-12-24 | **Every email whole:** an email split into several parts around its pictures (Apple Mail does this) shows all of them, not only the first; the length cap rose from 200,000 to 1,000,000 characters; and opening an email reads it fresh from Gmail, so mail saved before this change is shown whole too (Evok's saved copy is used if Gmail takes over 4 seconds). **Pictures show straight away, as in Gmail,** loaded through Evok (`GET /api/img`), so senders never see the user's IP address or device; they can still tell the email was opened, as with Gmail. Each picture address is signed for that user when the email is shown, so the proxy only fetches pictures from their own emails. The "Show images" button is gone. **Pictures and files inside an email:** pictures carried in the email (signatures, screenshots) show in place, and files are listed under it to open or download (`GET /api/attachment`), read from Gmail when the email is opened with the existing permission. Pictures open in place; other files download; over 4 MB opens in Gmail. Web links in plain-text emails are tappable. **Instant card colour and logo:** colours are kept on the device, and the next ten cards' logos and colours are loaded ahead, so a card has its colour when it appears; a late colour fades in. **No white gaps:** the card no longer bounces past its top or bottom, and the email frame is sized to its shown height after shrinking. No data model change. |
| D71 | 2026-12-26 | **Swipes turn the card like a book page.** Dragging a card (or an opened email) turns it on the edge away from the finger, in 3D; its free edge stays under the finger, and a shade deepens as it turns. Back to the centre it lies flat again, and the same drag can carry on the other way; let go early and it settles back; past the swipe point it turns away. The next card waits underneath, whole (logo, name, subject), and comes forward as the top one turns, then becomes the top card without a swap. Also fixed: the card's entrance animation kept its last frame, which overrode the drag's movement, so the card never visibly followed the finger. With reduced motion set on the phone, cards slide instead. No data model change. |
| D72 | 2026-12-27 | **Landing page: a full phone on mobile.** The hero and closing phones are drawn whole (bezel, side buttons, island, home bar) and show Evok's inbox as it really looks: top bar, a big card in the sender's colour with logo, name, subject and summary, and the tab bar; the top card swipes off and slides back, always opaque. On phones, "Continue with Google" stays at the bottom of the screen once the hero's button has scrolled away, and steps aside where the last button or the footer is in view. The System / Light / Dark switch left the footer (the sun/moon button in the top bar stays). The footer band and the page behind the landing use the landing's own background, so no section shows a different shade. The "already sorted" board fits its panel. No data model change. |
| D73 | 2026-12-27 | **Landing phone: ten cards that take turns.** The drawn inbox loops through ten emails in their senders' colours (a person, Spotify, Snapchat, Netflix, a flight desk, Airbnb, Uber, Swiggy, Amazon, LinkedIn). Each rests, then swipes right with a DONE stamp or left with a LATER stamp, and the next comes forward; the counter counts down. The marks are simple icons Evok draws, never the companies' logos, so the page cannot read as their endorsement. With reduced motion the first card stays. Load test recorded in `docs/LOAD-TEST.md`. No data model change. |
| D74 | 2026-12-27 | **The every-minute job keeps up with 1000 inboxes.** A load test (`docs/LOAD-TEST.md`) showed it handled only ~120 inboxes a minute with new mail, because each new email waits ~1 s for the AI ranking and only 5 inboxes ran at once. It now works on 60 inboxes at once and has its own 8 database connections through Supabase's pooler (pages still use one each); in the same test all 1000 busy inboxes updated and ranked in 30 s of the 40 s budget. Gmail's limits are per user, so no user's quota grows. At peak the job sends up to ~1000 AI requests a minute, which the OpenAI account's rate limit must allow. No data model change. |
| D75 | 2026-12-27 | **Storage fits 1000 users** (developer's choice: 30-day full copies, 90-day search with smaller vectors). Production used ~47 MB per account, almost all raw email HTML. Now: (1) email bodies are Brotli-compressed before AES-GCM encryption (new `v2.` format; `v1.` still reads); (2) full bodies are kept 30 days, then only an encrypted 400-character text preview for the card (opening an email reads Gmail, D70); (3) the word index and AI vectors are kept 90 days, and search covers 90 days; (4) vectors are 512 numbers at half precision (`halfvec(512)`, was `vector(1024)`), a quarter of the size. A daily clean-up in `/api/cron/renew-watch` shortens and drops what aged out and recompresses old bodies in batches. Data model change: migration 0011 empties `embeddings`, changes the column type and re-indexes the last 90 days. Privacy policy updated. |
| D76 | 2026-12-28 | **MVP walkthrough fixes** (developer's choice: fix all 7 found). (1) The inbox opens at the top after the tutorial. (2) The tutorial is tighter on phones so the practice card shows without scrolling. (3) On phones the Undo and limit messages show over the header, not over the card; over an open email and on PC they stay at the bottom. (4) PC: the page itself no longer scrolls (the background rings reached below the page); only the card scrolls. (5) Esc closes the top pop-up (Reply, AI reply, New email, Settings, Delete account) and only that one. (6) Shorter search hint so it fits on phones. (7) `/api/logo` answers 204 instead of 404 when a company has no logo, so browsers don't log an error for each sender. |
| D77 | 2026-12-28 | **Fanned deck and tilt swipe for inbox cards** (developer's choice: narrower card with the fan on phones and PC; replaces the D71 page-turn on inbox cards only, the opened email keeps it). The card is about 84% of the phone width; the next cards lean out behind it, right, left, right, each a little smaller and lower. Dragging, the card moves with the finger and leans towards it (up to 14°, pivoting below its bottom edge), and the next card swings in from the fan to the middle. Let go early and it springs back upright; past the swipe point or flicked, it flies off that side. Cards glide to their new place as the deck moves up. With reduced motion the card only slides. Feel taken from a public card-swiper demo; no code, design or images copied. |
| D78 | 2026-12-28 | **Alien reply button** (developer's choice: on the card and the opened email; tap opens a bubble; pixel-art alien; reacts to the voice). A small round button with Evok's own pixel-art alien (round, one antenna, big eyes, Evok red; not a game character or another company's mascot) replaces the card's mic button and the opened email's top-bar Reply; on the opened email it floats at the bottom right. Tapping it opens the reply as a small bubble growing out of the bottom-right corner (was a bottom sheet): type, or tap the alien inside it to talk and tap again to stop; Send, Mark done and Draft with AI as before. The alien blinks when idle, bounces, glows and opens its mouth with your voice while listening, and wiggles its antenna while your words are written down. With reduced motion it stays still. R still opens the reply. |
| D79 | 2026-12-29 | **Full-screen card, floating alien, To-do** (developer's choices: keep the bottom tabs; drop the fan on phones; phones only; on list screens the alien starts a new email by voice). Phones: the inbox card fills the whole screen edge to edge, with no side gaps or rounded corners, also while you scroll down to read the email; the Evok bar and the glass tab bar float over it, and the next card waits straight underneath (no fan). PC keeps the fanned deck (D77). The alien (D78) is no longer inside the card: it floats at the bottom right on every screen and stays put while you read. On the inbox it replies to the top card, on an open email it replies to that email, and on To-do, Mail and Search it opens New email already listening. The New email talk button is the alien too. "Later" is renamed **To-do** everywhere you see it (tab, page title, toasts, buttons, tutorial, landing page); the Gmail label stays "Later" so existing users don't get a second label. |
| D80 | 2026-12-29 | **Movable alien.** Drag the floating alien anywhere on the screen (top, middle, any side) and it stays there: the spot is remembered on that device (in the browser, not on the server) and shared by the inbox and the open email. It can't be dragged off the screen, and it keeps its place when the phone turns. A tap still opens it; a drag doesn't. |
| D81 | 2026-12-29 | **Busy Gmail, refused AI key, To-do and Search look.** Found in production: the OpenAI key is refused (401), so ranking, search indexing and voice fail, and Gmail answers "too many requests" (429), so All Mail waited about 9 s and then failed. Changes: an AI failure now pauses ranking only (the sync and the import go on); logs carry Google's reason code (status and reason only, never mail content); All Mail retries Gmail once instead of four times, tries again by itself up to three times, says "Gmail is busy right now" and offers Try again. To-do gets a calmer type scale (smaller title, sentence-case groups, date on each row, a small Move to inbox button). Search gets a sharper headline, a frosted search bar and a slow red aurora background (still with reduced motion). The key itself must be replaced in Vercel by the developer. |
| D82 | 2026-12-29 | **Gmail cool-down.** Production logs showed `gmail_429_rateLimitExceeded` for two accounts every minute; asking again each minute can keep Google's block going. When Gmail rate-limits an account, the minute job now leaves that account alone for 2 minutes, doubling on each refusal in a row (4, 8, 16, then 30 minutes at most); a good sync clears it. Stored in the existing `rate_limits` table (bucket `gmail_cooldown:<account id>`), so no schema change. Snooze restores, watch renewals and screens the user opens (All Mail) are not held back. |
| D83 | 2026-12-29 | **No Gmail calls at all during a cool-down.** Snooze restores and watch renewals (in the minute job and the daily watch job) now skip accounts that are cooling down (D82). A due snooze comes back on the first run after the wait (at most 30 minutes late); a watch is renewed then too, well inside Gmail's 7-day limit. |
| D84 | 2026-12-29 | **Gmail allowance per inbox.** Every Gmail call (minute job, push, import, every screen) first counts its Gmail quota cost against a per-inbox allowance kept in `rate_limits` (bucket `gmail_units:<account id>`, one-minute window): background work stops at 2,400 units a minute, screens at 3,000, half of the project's per-user limit (6,000). Over it, background work waits for the next minute (not a Gmail refusal, so no cool-down) and screens get `gmail_rate_limited` with the seconds left. If the database check itself fails the call goes ahead. Gmail's own "Retry after" time on a refusal sets the cool-down when it is longer (up to a day), and is not waited out inside a request. Catch-up after a gap takes at most 100 threads a run, resuming from the last history record handled. Gmail push skips accounts that are cooling down. The app shows a closable notice when an inbox has been refused for about 30 minutes (`gmailLimited` in `/api/me`). No schema change. Developer action: a separate Google project for local development, and asking Google to restore 15,000 units per user. |
| D85 | 2026-12-29 | **Phone menu.** A menu button at the top left (the logo is unchanged) opens a drawer from the left: Inbox and To-do with counts; All Mail, Starred, Sent, Drafts, and with Show more Important, Spam and Trash; Labels from the AI's categories (Needs action, Needs a reply, FYI, Promotions) with counts, which filter the inbox cards (a pill in the top bar clears it); Accounts, each opening its own folders, with + to add a Gmail account; Settings at the bottom. Only the idea is borrowed from another mail app; the look is Evok's. Mail left the bottom bar, which now holds Inbox, To-do, Search and New. Phones only; the PC sidebar is unchanged. |
| D86 | 2026-12-29 | **AI tasks in To-do** (developer's choices: a new table, the same AI call, ticking only marks the task, new mail only). The ranking call (prompt `rank-v2`) also returns up to 3 tasks per email: a title that starts with a verb (at most 80 characters), its own due date or none, and high or normal priority; none for promotions, rules-ranked mail (newsletters, no-reply senders) or mail the user sent. Bad entries are dropped, never the whole ranking. New table `tasks` (account, message, position, encrypted title, due date, priority, done_at), deleted with its email or account; ranking the same message again updates its tasks in place and keeps ticked ones. To-do shows "Tasks from your email" above the saved emails: open first, soonest due first; ticking fades a task for a day, and it can be ticked back. Tapping a task opens its email. The To-do count includes open tasks. `GET /api/tasks`, `PATCH /api/tasks/:id` `{done}`. Data model change: migration 0012. No extra AI cost beyond a few output tokens; old mail is not re-read. Privacy policy updated. |
| D87 | 2026-12-29 | **Nothing pokes a cooling inbox.** Found in production: Gmail refused all 3 inboxes for hours (17 refusals in a row) although the minute job asked only every 30 minutes, because swipes were still calling Gmail about once or twice a minute. Each swipe that failed stayed in the phone's queue and retried every minute, forever; swipes and other screens skipped the D82 cool-down; and Gmail's "too many requests" came back as a generic 502, so the phone never learned to wait. Now: (1) the Gmail allowance check (D84) refuses every call for an inbox that is cooling down, from any screen or job, and says how long to wait (at most 30 minutes at a time); (2) a refusal seen by a screen starts the cool-down (several at once count as one; the minute job keeps its own count); (3) Gmail refusals return 429 `gmail_rate_limited` with Gmail's own retry time (10 s to 30 min, else 60 s), not 502; (4) the phone's swipe queue waits that long (at most 30 minutes), and stops sending the rest of its queue in that pass. A swipe made while Gmail is busy still shows at once and is applied once Gmail allows it. |
| D88 | 2026-12-29 | **Ranking doesn't need Gmail; quieter logs.** Found in production: 23 inbox emails stayed unranked for hours, because the ranking catch-up downloaded each email from Gmail again and skipped inboxes that were cooling down. Now the catch-up ranks from Evok's stored copy when Gmail is busy, and the minute job ranks and indexes a cooling inbox's stored mail with no Gmail call. The stored copy has no newsletter headers (List-Unsubscribe and similar), so for those emails the Promotions label, no-reply senders and the AI decide; other Gmail errors still fail as before. The cool-down warning now carries Gmail's own retry time and its reason code (no personal data). Postgres notices such as "word is too long to be indexed" (one per long link) are no longer printed, since they buried real warnings. |
| D89 | 2026-12-29 | **To-do calendar.** The To-do tab opens with a desk-calendar card (the feel of a reference video the developer shared; Evok's own look and cherry red). A big count of what's open this month sits on top. Each day with something on it shows the sender's logo or initials, a date badge and a second tile behind when there is more than one; today is cherry. Tapping a day folds the month to that week and opens the day above it, with its items; tasks can be ticked there, and tapping an item opens the email. Months turn with a short page animation. On the calendar: AI tasks by due date; To-do emails by due date, else the day they come back from snooze; inbox emails with a due date that are action or score 70+ (not promo). An email with a task is shown once. Built in the browser from data Evok already loads: no new table or endpoint. The task list gains the sender's address (for the logo). Google Calendar is not connected (it would need a new Google permission). |
| D90 | 2026-12-29 | **Animated footer wordmark on the landing page.** Inspired by the feel of a template the developer shared (a kite that follows the cursor and lifts the letters), in Evok's own way: the pixel alien follows the cursor (or a finger) above the giant wordmark with a cherry tractor beam, and the letters under the beam lift, lean towards it and glow in lighter cherry shades. At rest the alien hovers over the "k" and the letters settle; the letters rise in one by one the first time the footer is seen. The letters are drawn from the logo's own path, unchanged, and only moved as wholes. Runs only while the footer is on screen; with reduce motion on, the alien and beam are hidden and the letters stay still. |
| D91 | 2026-12-30 | **Google's own error text in the cool-down warning.** The Gmail block lasted over 22 hours with `403 rateLimitExceeded`, no retry time, all 3 accounts at once, while Evok made almost no calls and the project quota stood at 0.23%. To see which limit Google means, the `gmail cooldown` warning now carries Google's message, cleaned: email addresses become `[email]`, only plain text characters stay, and it is cut to 240 characters. |
| D92 | 2026-12-30 | **The footer alien flies by itself (replaces D90's cursor follow, developer's request).** Each time the footer scrolls into view, the alien flies in from the left over about 3.6 s, beaming each letter up as it passes, and settles over the "k", bobbing. No cursor or touch input; it flies again after the footer has left the screen and comes back. |
| D93 | 2026-12-30 | **Error pages in Evok's style (developer's request).** Page not found (404), a page that broke (`error.tsx`), the last-resort `global-error.tsx`, and the app's "couldn't load" screen share one `ErrorScreen`: full cherry, a giant faint pixel code (404, 500) behind, the alien in a white badge, a big headline, one line, white pill buttons (Try again, Back to Evok). Only Next's digest is shown as a reference, never the error's text; the client log has the error's name and digest only. Home links do a full page load so the app restarts clean. The wordmark path moved to `lib/wordmark.ts` (unchanged) so server pages can draw it. |
| D94 | 2026-12-30 | **Cookie notice for new visitors (developer's request).** On the landing page, a first-visit card says Evok only uses cookies that keep you signed in (no ads or trackers) with Reject and Accept. The answer is kept on the device (`localStorage` `evok:cookies`); a short pill confirms "Cookies accepted" or "Cookies rejected. Only the essentials stay." Evok sets only essential cookies today, so either answer changes nothing now; any optional cookie or tracker added later must check `cookieChoice() === "accepted"` first. |
| D95 | 2026-12-30 | **The alien stands alone (developer's request).** The dark round backgrounds behind the alien are gone: the floating reply alien, the voice button in the email view and the talk button in the reply sheet. The alien is drawn larger in cherry with a thin white pixel outline and a soft cherry shadow (`.alien-solo`), so it reads on any card colour; while listening it glows (`.alien-solo-live`) and, in the sheet, grows with your voice. The logo is unchanged. |
| D96 | 2026-12-30 | **Gmail pacing fixed after D91 named the limit.** Google's message: 'Total Query Cost', limit 'Units per minute per user' (6,000 on this project). Cloud metrics showed one credential (Evok's) and almost all calls `threads.get`, in daytime bursts up to 2.5 a second, the largest on Dec 29 just before the block. Two gaps let Evok pass the limit: (1) a rate-limit refusal was retried up to 4 more times inside the request, each try counted by Google but charged once by Evok; now a Gmail rate-limit refusal is handed back at once (5xx errors still retry); (2) the one-minute allowance is a fixed window, so two windows back to back could send twice the allowance in one rolling minute; the allowance drops to 2,400 for screens and 1,800 for background, so even back to back it stays at 4,800, under 6,000. |
| D97 | 2026-12-30 | **Gmail calls paced per second.** After D96, each retry after 30 quiet minutes used only ~650 units and was still refused for 'Units per minute per user': Google enforces that quota over short windows (about 100 units a second per user for 6,000 a minute), and a catch-up sent ~65 thread fetches in a second or two. Each inbox's Gmail calls now share a lane on the server paced to 80 units a second, with a 40-unit burst (`server/google/pace.ts`, a leaky bucket). In memory only, per server: two servers working the same inbox at once could still add up, which the minute allowance (D96) bounds. A 20-thread folder page now takes about 2 s. |
| D98 | 2026-12-30 | **Landing page redesigned (developer approved the preview).** (1) Hero: the alien beside the swiping phone says what each card is; on desktop, To-do and Done labels light up with each swipe. (2) How it works: numbered steps 01-04, each with a small live demo, and the alien walks along the track. (3) One width (max-w-6xl) and spacing rhythm for every section. (4) Your data: one cherry panel, "Your mail stays yours.", the alien with a pixel padlock and the six promises as a list. (5) Closing: the whole phone shows; the footer wordmark sits closer (`FooterWordmark compact`). On phones the demo cards' colours are dimmed, same hues. The demo cards keep Evok's own icons, not companies' logos (pending the developer's call). Page in `landing-next.tsx`; parts stay in `landing.tsx`. |
| D99 | 2026-12-30 | **Inbox cards redesign, as a preview (pending the developer's approval).** Off for everyone; `?cards=next` turns it on for that tab, `?cards=old` off (`lib/preview-flag.ts`, sessionStorage). (1) Phones: the floating bar turns solid once the email scrolls up under it, so the labels no longer slide under it half cut. (2) White wordmark over coloured cards. (3) Smaller sender circle and a "Why it's here" strip: due date, the first file, number of messages, waiting on them. (4) To-do and Done buttons on the card (same fly-out as a swipe) and a one-time swipe hint on phones (`evok:swipe-hint`). (5) PC: a straight stack (`stackStyle`) instead of the tilted fan. (6) PC: "N to go", a cherry progress bar and "Clear N low". |
