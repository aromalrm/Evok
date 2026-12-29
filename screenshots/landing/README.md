# Landing page: screenshots and component names

Captured from the live site (evok-web.vercel.app) on 29 December 2026, phone (iPhone 13 size) and PC (1440 × 900), light and dark.
File names: `<phone|pc>-<light|dark>-<number>-<part>.png`. All code is in `web/src/app/landing.tsx` unless noted.

The page is the `Landing` component. From top to bottom:

| # | Screenshot | Component | What's in it |
|---|---|---|---|
| 01 | `*-01-topbar.png` | `TopBar` | Floating pill bar that stays at the top. `Wordmark` (Evok logo, links to the top), nav links **How it works · Privacy · FAQ** (PC), `ThemeToggle` (light/dark), **Log in**, **Get started** button. On phones: Get started plus a menu button (☰). |
| 11 | `phone-*-11-mobile-menu.png` | `TopBar` (open menu, `#mobile-menu`) | Phone drop-down: How it works, Privacy, FAQ, Log in, `ThemeToggle`. |
| 02 | `*-02-hero.png` | `Hero` (`#top`) | `Glow` (soft red halo and rings behind), headline "Email, sorted before you **open it**" with `Highlight` (red marker on "open it"), intro line, **Continue with Google** button (`GoogleMark`), "Free while in beta · Works on any phone", and the drawn phone: `Phone` (frame) holding `PhoneStack` (the looping demo cards). Sign-in error/notice messages appear here too. |
| 03 | `*-03-how-it-works.png` | `HowItWorks` (`#how`) | Headline "One stack, **every inbox,** always ranked.", intro line, four step cards: **Connect Gmail**, **Swipe**, **Reply by voice**, **Ask your inbox**. |
| 04 | `*-04-sorted.png` | `Sorted` | Panel "Your inbox, already sorted." with three columns of mini cards (**Needs you**, **Later**, **Low priority**) and a small Evok notification ("moved 'Approve the contract' to the top"). |
| 05 | `*-05-pair-panels.png` | `PairPanels` | Two panels. **Read before you open it.**: three Evok phone notifications and an "Ask your inbox…" box with a red arrow. **Replies in your voice.**: a voice note bubble (0:06) and a draft reply card with **Edit** and **Send**. |
| 06 | `*-06-promises.png` | `Promises` (`#privacy`) | "Your data · Here's what we promise." Six promise cards: **Never trains AI**, **Encrypted at rest**, **Nothing sends without you**, **Never sold, never ads**, **Gmail stays the source**, **Delete in one step**, then the **Read the privacy policy** link. |
| 07 | `*-07-faq.png` | `Faq` (`#faq`) | "Questions, answered." Seven questions that open and close: What does Evok read? · Does Evok train AI on my email? · What does it cost? · Is it Gmail only? · Will it send or delete anything on its own? · Does it work on my phone? · How do I delete my data? |
| 08 | `*-08-closing.png` | `Closing` | "You decide. Evok does the sorting.", "Your first ranked stack is ready a minute after you sign in.", **Continue with Google**, and a tilted `Phone` with `PhoneStack` (starting on a different card). |
| 09 | `*-09-big-wordmark-footer.png` | `BigWordmark` | Large pixel Evok logo (`Wordmark`), then the footer: © 2026 Evok · operator name, links **Privacy · Terms · Contact · Status**. |
| 10 | `phone-*-10-sticky-start.png` | `StickyStart` | Phones only: a floating **Continue with Google** button at the bottom once the hero's button has scrolled away; it hides near the closing button and footer. |
| 12 | `*-12-privacy-page.png` | `PrivacyPage` (`web/src/app/privacy/page.tsx`) | The privacy policy, full page. |
| 13 | `*-13-terms-page.png` | `TermsPage` (`web/src/app/terms/page.tsx`) | The terms, full page. |

Shared pieces used above:

| Component | Where it lives | Used in |
|---|---|---|
| `Wordmark` | `web/src/app/onboarding.tsx` | TopBar, BigWordmark |
| `ThemeToggle` | `web/src/app/theme-switch.tsx` | TopBar, mobile menu |
| `GoogleMark` | `web/src/app/onboarding.tsx` | Hero, Closing, StickyStart buttons |
| `Highlight` | `landing.tsx` | Hero headline (also onboarding) |
| `Glow` | `landing.tsx` | Hero background (also onboarding and inbox) |
| `Phone`, `PhoneStack` | `landing.tsx` | Hero, Closing |
| `useReveal` | `landing.tsx` | Fades sections in as you scroll (`.reveal`) |

In the section screenshots the floating top bar and the floating sign-in button are hidden, so they don't cover the section; they have their own screenshots (01, 10).
