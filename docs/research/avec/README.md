# Avec teardown (2026-12-16)

Source: https://www.avec.ai (marketing site). Screenshots in this folder: `desktop-01..14.png`, `mobile-01..14.png`, one per scroll section.

## What could and could not be captured

| Item | Status |
|---|---|
| Marketing site, all 14 sections, desktop + mobile | Captured |
| Web app | **Does not exist.** Avec ships native iOS and Mac apps only; every CTA goes to the App Store or a Mac download. |
| In-app onboarding | Not reachable from a browser (native apps). Mobbin has it, but the connector needs a paid Mobbin plan. |
| Public "system design" hints | From `/llms.txt`, see below. |

## Product, as the site describes it

- One card at a time, ranked by importance. Swipe right = done, left = later ("like Tinder for email").
- Desktop: work through the saved "later" items as a task list grouped by due date ("Due today", "No specific due date", "Follow up – awaiting reply 2+ business days").
- Unified view across several accounts.
- Voice drafting: hold to talk, say the gist, AI writes it "in your voice".
- Low-importance emails batched at the end of the stack with one-tap unsubscribe.
- Natural-language search with cited sources ("Find my 1099s from last year").
- Smart notifications that summarise what happened and what to do.
- An interactive 20-second "Stack Challenge" sorting game on the homepage.

## System design hints

- `/llms.txt` documents a deep link: `https://www.avec.ai/r/email?gmailId=<Gmail message id>`. So Avec keys emails on the **Gmail API message `id`** (not threadId, not RFC Message-ID); the link opens the native app or a fallback page. No public API.
- Gmail-only today ("Outlook, Android, and more" is a waitlist).
- Marketing site: Next.js (`/_next/static`), Tailwind v4, Vercel-style hosting.

## Visual system

| Token | Avec |
|---|---|
| Background | Warm off-white, about `#F6F5F3`; panels `#E5E2DC` |
| Primary | Saturated blue (`#0055FF`-ish) pill buttons, white outline secondary |
| Type | GT Standard (display, tight tracking -0.035 to -0.05em), Inter (UI) |
| Section colour blocks | Red-orange (voice), blue (your voice), amber (low priority), ocean photography (search, notifications) |
| Navigation | Full-screen scroll-snap sections, dot pager on the right, arrow-key paging |
| Cards | White, 12-16px radius, soft layered shadow, full-width blue "Reply / Hold to voice compose" button |

## What Evok takes and what it changes

Evok keeps the interaction model (already in the PRD) but uses its own look and names: see `docs/design/README.md`.
