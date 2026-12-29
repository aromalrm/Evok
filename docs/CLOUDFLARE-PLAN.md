# Plan: move the app from Vercel to Cloudflare Workers

Status: **approved in principle, on hold** (29 December 2026). The move starts after the next design changes and fixes; a PRD Decisions row is added when it starts. The Next.js upgrade (item 1) is already done.

## Scope

| Part | Today | After |
|---|---|---|
| App (Next.js 16) | Vercel, Mumbai region | Cloudflare Workers through the OpenNext adapter (`@opennextjs/cloudflare`) |
| Database | Supabase Postgres | **Unchanged**, reached through Cloudflare Hyperdrive (connection pooling) |
| Minute job | Supabase pg_cron calls `/api/cron/tick` | Cloudflare Cron Trigger (pg_cron kept as a fallback until it is proven) |
| Daily watch renewal | Vercel cron (`vercel.json`) | Cloudflare Cron Trigger |
| Gmail, OpenAI, Google sign-in | Unchanged | Unchanged (sign-in needs the new redirect URL) |

Out of scope: moving the database (D1 is SQLite and can't run pgvector, `tsvector`, row-level security or pg_cron).

## What in the code has to change

Checked against the code on 29 December 2026 and against the adapter's current docs.

| # | Item | Where | Change | Size |
|---|---|---|---|---|
| 1 | **Next.js version** | `web/package.json` | The adapter needs Next.js ≥ 16.5.2; Evok is on 16.5.1. Upgrade first, on its own. | S |
| 2 | **Shared database client** 🔴 | `web/src/db/index.ts` | `getDb` keeps one postgres.js client for the life of the server. Workers forbid reusing a connection across requests ("Cannot perform I/O on behalf of a different request"). Make one client per request through Hyperdrive and close it at the end; add `postgres` to `serverExternalPackages` so its Workers build is used. | M |
| 3 | **Private-address guard** 🔴 | `web/src/server/guarded-fetch.ts`, `unsubscribe.ts` | The image proxy and unsubscribe links stop Evok from being tricked into calling internal addresses. They use `node:dns` `lookup` and a pinned lookup on `node:http`; DNS is only partly supported on Workers, so this guard may silently not work. Rebuild it on `fetch`, with DNS over HTTPS for the check, plus tests. **Security-critical: it must be proven, not assumed.** | M |
| 4 | Logo lookup | `web/src/server/logos.ts` | `resolveTxt` (BIMI records): move to DNS over HTTPS. | S |
| 5 | Background work | `web/src/server/background.ts` | `after()` is supported by the adapter; check the Gmail webhook still answers at once. | S |
| 6 | Time limits | 8 routes with `maxDuration` | Workers count CPU time, not wall time. Raise the CPU limit in `wrangler.jsonc`, then measure the minute job and the first import with real data, since the compressed email storage is CPU-heavy. | M |
| 7 | Minute and daily jobs | `vercel.json`, `api/cron/*` | Add a `scheduled` handler that calls the same code, with the same `CRON_SECRET` check. | S |
| 8 | Build info | `api/health/route.ts` | `VERCEL_GIT_COMMIT_SHA`: set an `APP_VERSION` at build time instead. | S |
| 9 | Settings | Vercel env vars | Move every secret with `wrangler secret put`; update `web/.env.example` and `docs/DEPLOY.md`. No values in the repo. | S |
| 10 | Deploys | GitHub | A deploy workflow (tests, then `opennextjs-cloudflare deploy`), with preview deploys for pull requests. | S |

S = under a day, M = 1–3 days. **Total: about 1.5–2.5 weeks**, including testing.

## Steps

| Phase | What | Done when |
|---|---|---|
| 0. Decide | You agree; record it in the PRD's Decisions log | Decision row added |
| 1. Prepare on Vercel | Items 1, 2 (written so it works on both), 3, 4, 8. Ship to Vercel first. | Vercel production is unchanged; 455+ tests pass |
| 2. Build for Workers | Add the adapter, `wrangler.jsonc`, Hyperdrive, items 5–7 | `wrangler dev` runs the app locally against a test database |
| 3. Staging | Deploy to a `*.workers.dev` address with a **separate Supabase test project** and a test Gmail account | Sign-in, swipes, the minute job, push alerts, search and AI tasks all work; security review done |
| 4. Load test | The 10k-user test (also on the launch list), run against staging | No errors or timeouts at the target load |
| 5. Switch | Add the Cloudflare address to Google sign-in and the Gmail push endpoint; point the domain at Workers; keep Vercel running | A full day with no errors |
| 6. Clean up | After about a week: remove pg_cron's call to Vercel, then turn off the Vercel project | Vercel removed |

**Going back:** until phase 6, switching back is only a DNS change, because the database never moves.

## Risks

| Risk | How it's handled |
|---|---|
| The private-address guard is weaker on Workers | Phase 1 rebuild with tests; security review before staging |
| The minute job runs out of CPU time | Measure in phase 3; split the work across Queues if needed |
| Adapter bugs (Cloudflare now points new apps to its newer "vinext" framework, and keeps OpenNext for existing apps) | Staging first; Vercel stays ready to switch back to |
| Google needs the new address | Phase 5; with your own domain it's one change |
| Logs and alerts change | Workers Logs replace Vercel's; set up alerts again in phase 3 |

## Cost (check current prices)

| | Now (for launch) | After the move |
|---|---|---|
| Hosting | Vercel Pro, about $20/month plus usage | Workers Paid, about $5/month plus usage |
| Database | Supabase Pro, about $25/month | Same |

## Needs from you

1. Agree to the move (phase 0).
2. A Cloudflare account on Workers Paid, with an API token for deploys (you add it as a GitHub secret yourself; never paste it in chat).
3. A Supabase test project for staging.
4. Ideally your own domain first, so switching is a DNS change and Google's settings don't have to change twice.
