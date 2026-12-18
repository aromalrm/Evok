# Evok public launch (M12)

This guide takes Evok from private beta (up to 100 Google test users) to a public app anyone can sign in to.
M12 is done when **Google verification is submitted**. Follow the steps in order. All commands are for Windows CMD.

Google's rules and prices change. Before each step, check the current Google pages linked below.

The app side is already built:

- Privacy policy at `/privacy` and terms at `/terms`. They include Google's Limited Use sentence and India's DPDP Act contact details.
- Landing page at `/`. Signed-out visitors see what Evok does, how their data is handled, and links to both policies.
- Security headers on every page (CSP, HSTS, frame blocking).
- A "Public launch" section on `/status` that shows what is still missing.

---

## 1. Buy a domain and connect it

Google will only verify an app whose homepage, privacy policy and terms are on a domain you own. A `*.vercel.app` address is not accepted.

1. Buy a domain from any registrar (for example Cloudflare, Namecheap or GoDaddy).
2. Vercel → your Evok project → **Settings → Domains → Add**. Enter the domain and add the DNS records Vercel shows at your registrar.
3. Wait until Vercel shows the domain as **Valid Configuration**.

## 2. Set up the support address

Create the address you want users and Google to write to, for example `support@yourdomain`. Two ways:

- **Email forwarding at your registrar:** many registrars (Cloudflare Email Routing, Namecheap, and others) forward to your Gmail for free.
- **Google Workspace:** a paid mailbox on the domain.

Send a test email to the address and check that it arrives.

## 3. Set the launch settings on Vercel

Vercel → **Settings → Environment Variables** (Production). Add or update:

| Name | Value |
|---|---|
| `APP_URL` | `https://yourdomain` (no trailing slash) |
| `OPERATOR_NAME` | Your full legal name. It is shown in the privacy policy and terms as the person responsible for Evok. |
| `SUPPORT_EMAIL` | The support address from step 2 |

Then **redeploy**: Deployments → latest → ⋯ → Redeploy. The policy pages are built ahead of time, so they only show the new values after a redeploy.

In Google Cloud → **APIs & Services → Credentials → your OAuth client**, add the new redirect URI:

```
https://yourdomain/api/auth/google/callback
```

Keep the old one until the new domain works.

Check:

1. Open `https://yourdomain/status`. The **Public launch** rows should all be green.
2. Open `/privacy` and `/terms`. They should show your name and the support address.

## 4. Get legal advice (recommended)

The privacy policy and terms were written for Evok's actual data flows and Indian law (DPDP Act 2023 and IT Act 2000). They are not a lawyer's work. Before going public, ask a lawyer in India to review both pages. This matters most for the liability limit, users from the EU, and the grievance contact.

If anything changes, edit `web/src/app/privacy/page.tsx` or `web/src/app/terms/page.tsx`, and update `LEGAL_EFFECTIVE_DATE` in `web/src/lib/site.ts`.

## 5. Confirm providers do not train on your users' mail

The privacy policy promises this. Check each provider's current setting before launch:

| Provider | What to check |
|---|---|
| Anthropic | Commercial API terms: API inputs are not used for training by default. Check that no opt-in to data sharing is on in the Console. |
| Voyage AI | Dashboard → data usage / opt-out setting. Opt out of data use for training. |
| Deepgram | Evok already sends `mip_opt_out=true` with each request, so audio is not kept for model improvement. |
| Supabase / Vercel | They host data and do not train on it. Turn on Supabase's database backups and keep your project in a nearby region. |

## 6. Verify the domain with Google

1. Go to [Google Search Console](https://search.google.com/search-console) and sign in with the Google account that owns the Cloud project.
2. Add a **Domain** property and add the TXT record Google gives you at your registrar.
3. Wait until Search Console says the domain is verified.

## 7. Fill in the OAuth consent screen

Google Cloud → **Google Auth Platform → Branding** (older consoles call this "OAuth consent screen"):

| Field | Value |
|---|---|
| App name | `Evok` |
| User support email | Your support address |
| App logo | `web/public/icons/icon-512.png` (needs to be 120×120 px when uploaded; resize it to that size first). Adding a logo means Google must review the branding. |
| Application home page | `https://yourdomain` |
| Privacy policy link | `https://yourdomain/privacy` |
| Terms of service link | `https://yourdomain/terms` |
| Authorized domains | `yourdomain` |
| Developer contact | Your email |

Under **Data Access**, the scopes must match exactly what Evok asks for:

- `openid`, `email`, `profile`
- `https://www.googleapis.com/auth/gmail.modify` (restricted)

Do not add scopes Evok does not use. Google rejects apps that ask for more than they need.

## 8. Write the scope justification

Google asks why each sensitive or restricted scope is needed. You can paste this and adjust it:

> Evok is an email triage app for Gmail. It reads the user's inbox to rank each thread by importance and to show one card at a time with a short AI summary and suggested replies. `gmail.modify` is needed for these features:
> - Reading messages and threads to rank and summarize them.
> - Archiving a thread (removing the INBOX label) when the user marks it done, and moving it back to the inbox when they undo.
> - Creating and applying a "Later" label when the user snoozes a thread, and removing it when the thread returns.
> - Sending replies the user has reviewed, written or dictated, from the user's own address.
> - Sending an unsubscribe email when the sender only supports mailto unsubscribe and the user asks for it.
>
> `gmail.readonly` is not enough because Evok changes labels and sends replies at the user's request. `gmail.send` and `gmail.compose` alone are not enough because Evok also has to read mail and change labels. Evok never deletes mail permanently. Its use of data follows the Google API Services User Data Policy, including the Limited Use requirements, as stated in the privacy policy.

## 9. Record the demo video

Google wants a video that shows the whole sign-in flow and how each scope is used. Upload it to YouTube as **Unlisted** and paste the link in the verification form.

Use a test Gmail account that holds no private mail. Script, about 3–4 minutes:

1. Open `https://yourdomain` and show the landing page and the privacy link.
2. Click **Continue with Google**. On Google's consent screen, show the browser address bar with the OAuth `client_id` visible, and show that the app name is Evok and the scopes are listed. Allow.
3. Show the first import, then the stack of ranked cards. Open a thread to show it was read (reading scope).
4. Swipe a card away to mark it done, then press **Undo**. Show in Gmail that the thread left the inbox and came back (modify scope). Snooze another card and show the "Later" label in Gmail.
5. Open the reply composer, pick a suggested reply, edit it, and send. Show the sent reply in Gmail (send scope).
6. In the low-priority list, unsubscribe from one sender.
7. Open **Settings**: show the Privacy policy and Terms links, then **Delete account** (you can cancel at the last step), and show that disconnecting revokes access.

Speak or caption each step in English.

## 10. Move to production and submit

1. Google Auth Platform → **Audience** → **Publish app** (moves it from Testing to In production).
2. Google opens verification. Fill in the form with the justification (step 8) and the video link (step 9), then submit.
3. Google writes to the developer contact email. Answer quickly; each reply resets their queue.

Until verification is approved, users who are not test users will see an "unverified app" warning, and there is a limit of 100 new users. Keep the beta on test users until then.

**M12's check is done when this form is submitted.**

## 11. CASA security assessment

Because `gmail.modify` is a restricted scope, Google also requires a yearly security assessment (CASA) by an approved assessor. Google tells you the tier during verification; apps like Evok are usually asked for Tier 2.

1. Wait for Google's email asking for the assessment. It names the tier and lists the approved assessors.
2. Pick an assessor from Google's [App Defense Alliance list](https://appdefensealliance.dev/casa) and ask for quotes. Prices vary by assessor and tier, and change over time.
3. The assessor scans the app and asks questions. Points that help Evok:
   - Google tokens are encrypted at rest (AES-256-GCM, `ENCRYPTION_KEY`).
   - Email bodies, subjects and tokens are never logged.
   - Security headers (CSP, HSTS, `frame-ancestors 'none'`) are in `web/src/lib/security-headers.ts`.
   - Rate limits on the costly and sensitive API routes (AI drafts, voice, search, unsubscribe); sessions are signed, `HttpOnly`, `Secure` cookies.
   - Account deletion revokes the Google grant and deletes all data (`/api/account`, DELETE).
   - Email HTML is shown in a sandboxed iframe with its own policy; remote images stay blocked until the user asks.
   - If the scan flags `'unsafe-inline'` in `script-src`: it is needed because Evok uses Next.js partial prerendering, whose prebuilt page shell carries inline scripts that cannot hold a per-request nonce. The risk is limited by `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `connect-src 'self'` (a script could not send data anywhere else), React escaping all text, and email HTML being sanitised and shown in a sandboxed frame without scripts. If the assessor still requires a nonce, the fix is to turn off partial prerendering and add a nonce in `proxy.ts` (every page then renders per request).
4. Fix anything the assessor finds, then they send the letter of validation to Google.
5. Repeat every 12 months.

## 12. After approval

- Remove the 100-user test list limit from your plans: anyone can now sign in.
- Keep an eye on costs: `AI_DAILY_*` limits in Vercel cap each user's daily AI use.
- Watch the support inbox. The DPDP Act expects grievances to get a reply in reasonable time; the privacy policy promises it.
