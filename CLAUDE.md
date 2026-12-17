# Evok

AI email triage for Gmail. Spec: `docs/PRD.md` (read its Decisions log first).
Evok is a **web app only** in `web/` (Next.js on Vercel, Supabase Postgres). No native app: on phones it is a mobile-first, installable web app (PWA). See PRD D41.

## Rules

- Work on one milestone at a time; commit after each passing check.
- Write tests for sync, ranking and every API endpoint.
- Never commit secrets; keep them in `.env` and maintain `web/.env.example`.
- Never send, delete or archive real mail in tests; mock Gmail.
- The developer uses Windows with CMD: give all commands in CMD syntax.
- Check current library docs before adding a dependency (for Next.js, read `web/node_modules/next/dist/docs/` — see `web/AGENTS.md`).
- Ask before changing the stack or data model; record agreed changes in the PRD's Decisions log.
- Never log email bodies, subjects or tokens.

## Commands (run inside `web\`)

| Task | Command |
|---|---|
| Install | `npm install` |
| Dev server | `npm run dev` |
| Lint / types / tests | `npm run lint`, `npm run typecheck`, `npm test` |
| Build | `npm run build` |
| New migration | `npm run db:generate` |
| Apply migrations | `npm run db:migrate` |
