# Evok web design: "paper and ink"

Screens: `docs/design/screens/` (desktop 1440x900 and mobile 390x844, rendered from the real app with mocked API data).

## Principles

1. **One thing at a time.** The card is the hero; everything else is quiet.
2. **Two gestures, two colours.** Lime always means Done, lilac always means Later. Ember only marks high priority.
3. **Editorial, not app-generic.** Serif display headlines, mono eyebrows and chips, sans for reading.
4. **Keyboard-first on desktop.** Every action shows its key.

## Tokens (`web/src/app/globals.css`)

| Token | Value | Use |
|---|---|---|
| `paper` | `#f6f3ed` | App background |
| `card` | `#fffdf9` | Cards, sheets |
| `ink` | `#191815` | Text, primary buttons |
| `lime` | `#c8f04f` | Done, success, progress, focus ring |
| `lilac` | `#c9bcff` | Later, snoozed, needs reply |
| `ember` | `#ff5b35` | High priority, offline, recording |
| zinc scale | remapped to warm neutrals | Every existing `zinc-*` class |
| `font-display` | Instrument Serif | Headlines, subjects |
| `font-sans` / `font-mono` | Geist / Geist Mono | UI / eyebrows, chips, keys |
| Utilities | `btn-ink`, `btn-ghost`, `surface`, `kbd`, `eyebrow` | Shared building blocks |

Dark mode follows the system and is supported throughout.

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
- Card: avatar with a stable tint per sender, serif subject, mono chips, "Evok summary" panel. Dragging tints the card lime or lilac and shows a stamp.
- Controls: Later, Open, Done pills plus a key legend. Undo toast is an ink pill with a lime Undo button.
- Thread view: serif subject, dark summary panel with priority correction, message cards, sticky Reply / Later / Done bar.
- Empty states have their own voice: "Inbox zero.", "Nothing waiting.", "Ask your inbox." with example questions.

## Not done yet (ideas from the Avec teardown)

- Later list grouped by due date and "awaiting reply" (needs a server field for follow-ups).
- Batched low-priority screen with one-tap unsubscribe (needs List-Unsubscribe parsing).
- Multiple Gmail accounts in one view (data model change).
