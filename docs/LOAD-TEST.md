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

Nothing failed, but with new mail it keeps up with about **120 inboxes a minute**, because each new
email is ranked by the AI (about 1 s) inside the same loop. At 1000 busy inboxes each one is
refreshed about every 8 minutes, and every run reports "skipped".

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
