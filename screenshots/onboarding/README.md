# Onboarding: screenshots and component names

Retaken on 29 December 2026 from the current code, on a phone (iPhone 13 size) and a PC (1440 × 900), in light and dark mode.
File names follow `<phone|pc>-<light|dark>-<number>-<screen>.png`. All the code is in `web/src/app/onboarding.tsx`.

New visitors who aren't signed in see the landing page. Onboarding is what comes after signing in with Google, plus the "sign in again" screen.

## The screens, in order

| # | Screen | Component | Shown when |
|---|---|---|---|
| 1 | `1-sign-in-again` | `Welcome` (with `reauth`) | Your Google sign-in has expired |
| 2 | `2-importing-start` | `Importing` (count 0) | Just after the first sign-in |
| 3 | `3-importing-progress` | `Importing` (count > 0) | While your mail is being read |
| 4 | `4-tutorial-swipe-right` | `Tutorial`, step 1 ("done") | Once importing is finished |
| 5 | `5-tutorial-swipe-left` | `Tutorial`, step 2 ("later") | After the first practice swipe |
| 6 | `6-tutorial-reply-tone` | `Tutorial`, step 3 ("tone") | After the second practice swipe |

## The frame every screen shares: `Shell`

| Part | Name in code | What it is |
|---|---|---|
| Background | `Glow` | A soft red glow with faint rings behind the page |
| Top bar | `Shell` header | A floating, rounded bar |
| ↳ Logo | `Wordmark` | The pixel-style Evok logo |
| ↳ Step dots | `Shell` (`step`) | Three dots on tutorial screens only; the current one is a long red bar |
| ↳ Theme button | `ThemeToggle` (`theme-switch.tsx`) | The moon/sun button that switches light and dark mode |
| ↳ Skip | `Shell` (`onSkip`) | Tutorial screens only: skips the tutorial and opens the inbox |
| Label pill | `Headline` (`eyebrow`) | A small pill with a red dot, such as "Signed out", "Setting up", "Gesture 1 of 2" or "Optional" |
| Big title | `Headline` | The large heading; its key word gets the red marker (`Highlight`) |
| Text under the title | `Lead` | One or two lines of explanation |
| Layout | `Shell` (`side`) | **Phone:** one centred column. **PC:** a split screen, with the words on the left and a white panel on the right holding the thing to look at or try |

## What each screen holds

**1. Sign in again** (`Welcome`)
- Pill: "Signed out". Title: "Welcome **back**".
- Text: "Your Google sign-in expired…"
- **Reconnect Gmail** button, with the Google logo (`GoogleMark`).
- `Note`: a red message box that only appears when there's an error or notice.
- No split screen on PC: it's one centred column.

**2–3. Importing** (`Importing`)
- Pill: "Setting up". Title: "Hi Aromal, reading your **inbox**". Text: "Under a minute for most inboxes…"
- `ImportSteps`, a card (the right-hand panel on PC) with:
  - a progress bar: a red shimmer moving along it;
  - three steps:
    - ✓ **Gmail connected** (red tick)
    - ⟳ **Reading the last 7 days** (spinning), showing "Fetching your threads" or "214 conversations so far"
    - **Ranking by what needs you** (greyed out, not started yet)

**4–5. Practise the swipes** (`Tutorial` + `PracticeCard`)
- Pill: "Gesture 1 of 2" or "Gesture 2 of 2". Titles: "Swipe right when it's **done**" and "Swipe left to see it **later**", each with a short explanation.
- `PracticeCard`, a sample email card you can drag:
  - Tags: High priority, Action, Due Thu (the second card has FYI).
  - Time, sender, subject and a one-line summary (`DemoCardBody`).
  - A dashed outline around it, which lights up while you drag.
- Two round buttons under the card: **←** Later and **✓** Done. Only the one for the current gesture is active.
- A hint: "Drag the card or tap ✓", or on PC "…or press →/←".
- `SetupSteps`, PC only: a list of the three steps on the left (Swipe right · Swipe left · Your tone). Finished steps get a red tick, the current one sits in a white box, and the rest are greyed out.

**6. Your writing tone** (`Tutorial`, tone step)
- Pill: "Optional". Title: "How do you **sound**?" Text: how to reply, and that Evok's AI drafts can match your tone.
- A tone panel:
  - "Your writing tone", a text box with an example in grey;
  - three quick-pick buttons: Short and direct · Friendly, casual · Formal and precise.
- **Open my inbox**: saves the tone (if you set one) and finishes onboarding.
- `ShortcutLegend`, PC only: keyboard keys → done · ← later · ↵ open · R reply · Z undo.
- `SetupSteps` (PC): the first two steps are ticked and "Your tone" is the current one.
