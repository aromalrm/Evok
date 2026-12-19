# Evok web design: black, white and cherry

Screens: `docs/design/screens/` (desktop 1440x900 and mobile 390x844, rendered from the real app with mocked API ## Principles

1. **One thing at a time.** The card is the hero, styled like a dating-app profile card: dark, info stacked at the bottom, big name, pill tags.
2. **Three colours only.** Black, white and cherry red. Cherry means Done, the primary action and high priority.
3. **Heavy, friendly type.** Montserrat ExtraBold for headlines and names, Figtree for reading. Headline emphasis is red, not italic.
4. **Round, tactile controls.** Large circular action buttons (Later, Open, Done), rotated DONE / LATER stamps while dragging.
5. **Keyboard-first on desktop.** Every action shows its key.

Inspired by Tinder's interaction patterns; Evok uses no Tinder fonts, logos, names or assets (its typeface is proprietary).

**Wordmark (D49):** "Evok" drawn in square pixel blocks, two blocks thick with stepped corners, in cherry `#d2042d`, no icon or dot. One SVG path on a 27 x 8 grid (`Wordmark` in `src/app/onboarding.tsx`), used in every header, the loading screen and the giant landing footer. Preview: `wordmark-pixel.png`.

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

Every screen after sign-in uses the landing page's look (D51): soft cherry halo and rings, floating pill bar (wordmark, step dots, theme toggle, Skip), a small eyebrow pill, a centred headline with one cherry-highlighted word, and white rounded panels. The practice card stays dark, like the real inbox cards. Screens: `screens/*-24` to `*-27`.

| Step | Screen | Notes |
|---|---|---|
| 1 | Landing | Signed-out visitors (D48). Reconnect screen for an expired Google sign-in uses the same frame |
| 2 | Importing | "Hi {name}, reading your inbox", live conversation count, three-step checklist panel |
| 3 | Gesture 1: swipe right | Practice card; swipe, press →, or tap the ✓ button to continue |
| 4 | Gesture 2: swipe left | Same, for Later |
| 5 | Your tone (optional) | Saved with the existing `PATCH /api/me`; preset chips |
| → | Inbox | Tutorial flag is `localStorage["evok:onboarded"]`, per device; Skip is always available |

## Inbox

Same look as the landing page (D52): cherry halo and rings behind everything, floating pill bars, white rounded panels (`panel` utility), the landing's heavy sans for headings with one highlighted word. Screens: `screens/*-28` to `*-34`.

- Header: floating pill with the wordmark, pill tabs Inbox / Later / Ask (active tab is black), cherry avatar button for the menu (Settings, Sign out), sync indicator.
- Desktop three columns: a "Today" panel (cleared count, bar, time left), the card stack, and an "Up next" panel (next six, priority dot, click to open).
- Card: white (near-black in dark mode), like the landing phone. Priority, category, needs-reply and due pills on top with the time; avatar and sender, a big bold subject and the summary in a soft grey box at the bottom. High priority gets a faint cherry glow in the corner. Dragging tints it cherry (Done) or grey (Later) and shows a rotated stamp in the middle.
- Controls: round Later (clock) and Open (arrow) buttons, a big solid cherry Done button, and a key legend. Undo toast is a black pill with a cherry Undo button.
- Thread view: floating Back pill, big bold subject, dark summary panel with priority correction, white message panels, floating Reply / Later / Done pill bar (Done is cherry).
- Later list: grouped into Overdue, Due today, Follow up, Due this week and No due date, each group a white panel, with due, waiting and snooze pills (`web/src/lib/later-groups.ts`).
- Ask: centred "Ask your inbox" headline, a pill search box, example-question chips, answers in a white panel with numbered source links.
- Empty states: "Inbox zero" with a solid cherry check, "Nothing waiting".
- Phones: the bottom tab bar is a floating pill; the active tab is a black pill with a cherry count badge.

## On phones (web app only, D41)

Evok has no native app. On a phone the same web app looks and behaves like one:

- **Installable:** web manifest (`web/src/app/manifest.ts`), pixel "Evok" icon on white (D50; `web/public/icons/`, `web/src/app/icon.svg`, `favicon.ico`, `apple-icon.png`; preview `app-icon.png`), full screen from the home screen, iOS web-app metadata. Settings shows an "Add Evok to your home screen" card: an Install button on Android/Chrome, Share → Add to Home Screen steps on iPhone (needed there for push).
- **App chrome:** compact header, bottom tab bar (Inbox, Later, Ask with counts) below 640px; desktop keeps the segmented tabs.
- **Safe areas:** `viewport-fit=cover` plus `pt-safe`, `pb-safe*` utilities around the notch and home bar; sheets, toasts and the thread footer sit above them.
- **Feel:** card height fits the screen (`dvh`), no rubber-band overscroll, no tap flash, no double-tap zoom delay, 16px fields so iOS doesn't zoom, a short vibration when a swipe lands (Android), key hints hidden.

Screens: `mobile-*.png` (390x844, iPhone user agent), including `mobile-14-settings.png`.
- **Offline:** the home-screen app opens with no signal (service worker shell) and shows cached cards; an "Offline" pill sits under the header. Sheets lift above the iPhone keyboard.

## Low-priority list (M9) and two accounts (M10)

- When the stack reaches the low-priority pile it becomes one card: "N low priority.", a cherry **Clear all**, and a row per sender with **Unsubscribe** (filled: one tap; outlined ↗: opens the sender's page; none: no unsubscribe header). "Review them one by one" brings the cards back. Screens `*-15-low-priority-batch.png`.
- With two or more Gmail accounts, cards carry an inbox pill (✉ domain, or the Gmail username) and Settings lists the accounts with Disconnect and "+ Add another Gmail account". Screens `*-16-two-accounts-card.png`, `*-17-settings-accounts.png`.

## Landing and legal pages (M12, rebuilt in D48)

- Signed out, `/` is the landing page (`src/app/landing.tsx`), modelled on the structure of getstanley.ai (see `docs/research/stanley/`) in Evok's colours: floating pill nav, centred headline with "open it" on a cherry gradient pill, a phone showing the swiping card stack, how-it-works tiles, an "already sorted" board, summary and voice-reply panels, promise cards, FAQ, closing panel with a tilted phone, and a giant "evok." footer. Sections fade up as they scroll in (off with reduced motion). Screens `*-18-landing.png`, `*-22-landing-dark.png`, `*-23-landing-full.png`.
- `/privacy` and `/terms` use the same black and white type with a cherry back link and narrow reading column (`.legal` in `globals.css`). Screens `*-19-privacy.png`.

## Light and dark mode

- Settings > **Appearance**: System / Light / Dark. System follows the phone or computer, live. The choice is saved on the device and applied before the first paint, so there is no flash. Signed-out pages (landing, privacy, terms) also have a round moon/sun button in the header that flips light and dark in one tap, and the three-way switch in the footer. Screens `*-22-landing-dark.png`. Screens `desktop-20-settings-appearance-dark.png`, `desktop-21-thread-dark.png`.
- The "Your data" band on the landing page stays black in both modes. Email HTML stays on a white sheet in dark mode, because senders design their emails for white.

## Not done yet (ideas from the Avec teardown)

- Batched low-priority screen with one-tap unsubscribe (needs List-Unsubscribe parsing).
- Multiple Gmail accounts in one view (data model change).
