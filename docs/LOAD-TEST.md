# Load test

Run on 2026-12-27 against a throwaway local Postgres 16 (60 connections, like Supabase's small
compute), with **fake Gmail and fake OpenAI** that answer after realistic delays: Gmail call
150 ms, Google token 100 ms, AI ranking 1000 ms, search embedding 300 ms. No real mail, Google
account or OpenAI key was used.

## 1. The every-minute job (`runTick`)

As production runs it: one function, one database connection, a 40-second budget, 5 inboxes at a time.

| Inboxes | New email per inbox | Updated that minute | Left for a later minute | Failed |
|---|---|---|---|---|
| 100 | 0 | 100 (5.2 s) | 0 | 0 |
| 100 | 1 | 100 (34.9 s) | 0 | 0 |
| 500 | 0 | 500 (25.8 s) | 0 | 0 |
| 500 | 1 | 120 | 380 | 0 |
| 1000 | 0 | 787 | 213 | 0 |
| 1000 | 1 | 120 | 880 | 0 |

Nothing failed, but with new mail it kept up with only about **120 inboxes a minute**, because each
new email is ranked by the AI (about 1 s) inside the same loop. At 1000 busy inboxes each one was
refreshed about every 8 minutes, and every run reported "skipped".

### After the fix (D74): 60 inboxes at once, 8 database connections for the job

| Inboxes | New email per inbox | Updated that minute | Left for later | Failed | Time |
|---|---|---|---|---|---|
| 100 | 0 | 100 | 0 | 0 | 0.6 s |
| 100 | 1 | 100 | 0 | 0 | 3.7 s |
| 500 | 0 | 500 | 0 | 0 | 2.4 s |
| 500 | 1 | 500 | 0 | 0 | 15.8 s |
| 1000 | 0 | 1000 | 0 | 0 | 4.6 s |
| 1000 | 1 | 1000 | 0 | 0 | 30.3 s |

All 1000 new emails were ranked. "One new email in every inbox every minute" is a worst case: a
typical inbox gets far less. At that rate the job sends about 1000 AI requests a minute, so the
OpenAI account's rate limit must allow it; when it does not, ranking fails for that minute and
is retried the next.

## 2. 1000 people opening the app at once (`GET /api/feed`)

The production build (`next start`), one server, one database connection, 20 ranked emails per user.

| At once | Answered | Median | Slowest |
|---|---|---|---|
| 100 | 100 | 0.30 s | 0.35 s |
| 500 | 500 | 0.93 s | 1.18 s |
| 1000 | 1000 | 1.72 s | 2.20 s |

No errors. Vercel spreads requests over many servers, so production should be faster; each
server then holds its own database connection, which Supabase's pooler shares.

## 3. Storage (production data, not a test)

141 MB for 3 accounts, about 47 MB per account, mostly full email copies: about 40-47 GB for 1000 users.

## Not covered

Supabase's connection pooler under many servers, OpenAI's real rate limits, Gmail's real
quotas, and swipes (they call Gmail).

## Run it again

Needs a throwaway Postgres with pgvector and the migrations applied. **It wipes that database.** Never point it at Supabase.

```bat
cd web
set LOAD_DATABASE_URL=postgresql://postgres@localhost:5499/evok_load
npm run test:load
```
