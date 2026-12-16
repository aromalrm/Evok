# Evok web design: black, white and cherry

Screens: `docs/design/screens/` (desktop 1440x900 and mobile 390x844, rendered from the real app with mocked API ## Principles

1. **One thing at a time.** The card is the hero, styled like a dating-app profile card: dark, info stacked at the bottom, big name, pill tags.
2. **Three colours only.** Black, white and cherry red. Cherry means Done, the primary action and high priority.
3. **Heavy, friendly type.** Montserrat ExtraBold for headlines and names, Figtree for reading. Headline emphasis is red, not italic.
4. **Round, tactile controls.** Large circular action buttons (Later, Open, Done), rotated DONE / LATER stamps while dragging.
5. **Keyboard-first on desktop.** Every action shows its key.

Inspired by Tinder's interaction patterns; Evok uses no Tinder fonts, logos, names or assets (its typeface is proprietary).

## Tokens (`web/src/app/globals.css`)

| Token | Value | Use |
|---|---|---|
| `paper`, `card` | `#ffffff` | Background, sheets |
| `ink` | `#0a0a0b` | Text, cards, secondary buttons |
| `cherry` | `#d2042d` | Done, primary CTA, high priority, focus |
| `cherry-deep` | `#a10022` | Hover, red text on white |
| `ash` | `#ececef` | Later, snoozed, quiet fills |
| zinc scale | neutral greys | Every existing `zinc-*` class |
| `font-display` | Montserrat 800, -0.035em | Headlines, sender names |
| `font-sans` / `font-mono` | Figtree / Geist Mono | UI / keyboard hints only |
| Utilities | `btn-cherry`, `btn-ink`, `btn-ghost`, `btn-round`, `surface`, `kbd`, `eyebrow` | Shared building blocks |

Dark mode: pure black background, same accents.

ghout.

## Onboarding flow (`web/src/app/onboarding.tsx`)

| Step | Screen | Notes |
|---|---|---|
| 1 | Welcome | Value line, Google button, three trust points, looping demo stack |
| 2 | Importing | Personal greeting, live conversation count, three-step checklist |
| 3 | Gesture 1: swipe right | Practice card; must swipe (or press →) to continue |
| 4 | Gesture 2: swipe left | Same, for Later |
| 5 | Your tone (optional) | Saved with the existing `PATCH /api/me`; preset chips |
| → | Inbox | Tutorial flag is `localStorage["evok:onboarded"]`, per device; Skip is always available |

## Inbox

- Sticky header: wordmark, segmented Inbox / Later / Ask, avatar menu (Settings, Sign out), sync indicator.
- Desktop three columns: session progress (cleared count, bar, time left), the card stack, and "Up next" (next six, priority dot, click to open).
- Card: black gradient card (red glow for high priority), time and message-count bars on top, sender name, subject, pill tags and summary at the bottom. Dragging tints it red (Done) or white (Later) and shows a rotated stamp.
- Controls: round Later (clock), Open (arrow) and Done (red check) buttons plus a key legend. Undo toast is a black pill with a red Undo button.
- Thread view: bold subject, dark summary panel with priority correction, message cards, sticky Reply / Later / Done bar.
- Later list: grouped into Overdue, Due today, Follow up, Due this week and No due date, with due, waiting and snooze pills (`web/src/lib/later-groups.ts`).
- Empty states have their own voice: "Inbox zero.", "Nothing waiting.", "Ask your inbox." with example questions.

## Not done yet (ideas from the Avec teardown)

- Batched low-priority screen with one-tap unsubscribe (needs List-Unsubscribe parsing).
- Multiple Gmail accounts in one view (data model change).
