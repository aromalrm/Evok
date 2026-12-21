# Deploy Evok (M8: go live)

The goal: your real Gmail inbox working on your Vercel URL, as a **private beta** (Google test users only, up to 100).
Budget target: under $20/month, using free tiers.

Commands are for **Windows CMD**, run inside `web\` unless stated.
After each step, open `https://YOUR-APP.vercel.app/status`: it shows a checklist of every setting, ticked when it is present and well-formed. It never shows a value.

You already have: **Vercel linked to GitHub** (Root Directory `web`).

---

## Step 0 · Find your Vercel URL

1. Vercel → your project → **Domains**. Note the production URL, for example `https://evok-abc.vercel.app`.
2. Everywhere below, `APP_URL` means that URL, **no trailing slash**.

## Step 1 · Supabase (database)

1. Go to supabase.com → **New project**. Pick the region closest to your Vercel region: the app pins its functions to Mumbai (`"regions": ["bom1"]` in `web/vercel.json`), so pick **South Asia (Mumbai)**, or change that line to match your database. Save the database password somewhere safe.
2. **Connect** (top bar) → **Connection string**:
   - **Transaction pooler** (port 6543) → this is `DATABASE_URL`.
   - **Session pooler** (port 5432) → this is `MIGRATION_DATABASE_URL`.
   Replace `[YOUR-PASSWORD]` in both.
3. You do not need to enable pgvector by hand: the first migration does it.

Free tier: 500 MB database. Fine for a beta; note that free projects pause after a week with no activity.

## Step 2 · Google Cloud (sign-in, Gmail, push)

### 2a. Project and APIs
1. console.cloud.google.com → create a project, for example `evok-prod`. Note the **project ID**.
2. **Billing** (optional): Pub/Sub (instant new mail, step 2d) needs a billing account; Evok's usage stays inside the free tier. Without billing, skip step 2d: the every-minute tick (step 2e, run from Supabase) still brings new mail within a minute.
3. **APIs & Services → Library**: enable **Gmail API** (and **Cloud Pub/Sub API** if you use step 2d).

### 2b. OAuth consent screen (Google Auth Platform)
1. **Branding**: app name `Evok`, your support email, and your Vercel URL as the home page.
2. **Audience**: User type **External**, publishing status **Testing**.
3. **Test users**: add every Gmail address that will use the beta (yours first). Only these can sign in.
4. **Data access → Add scopes**: `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/gmail.modify`.

### 2c. OAuth client
1. **Clients → Create client** → type **Web application**.
2. **Authorised redirect URIs**, add both:
   - `http://localhost:3000/api/auth/google/callback`
   - `APP_URL/api/auth/google/callback`
3. Copy the **Client ID** → `GOOGLE_CLIENT_ID` and the **Client secret** → `GOOGLE_CLIENT_SECRET`.

### 2d. Gmail push via Pub/Sub (optional but recommended: instant new mail)
1. **Pub/Sub → Topics → Create topic**: ID `gmail-push`. Full name `projects/PROJECT_ID/topics/gmail-push` → `GMAIL_PUBSUB_TOPIC`.
2. Open the topic → **Permissions → Add principal**: `gmail-api-push@system.gserviceaccount.com`, role **Pub/Sub Publisher**. (Gmail needs this to publish.)
3. **IAM & Admin → Service accounts → Create**: name `evok-pubsub-push`, no roles. Its email → `PUBSUB_SERVICE_ACCOUNT`.
4. **Pub/Sub → Subscriptions → Create**:
   - Topic: `gmail-push`, delivery type **Push**.
   - Endpoint: `APP_URL/api/webhooks/gmail`
   - **Enable authentication**, service account `evok-pubsub-push@…`, audience: leave empty (it defaults to the endpoint URL).
   - Acknowledgement deadline: 60 seconds.

### 2e. Every-minute tick (required)
Vercel's free plan only runs daily crons, so Supabase calls the tick every minute (restores snoozes, polls for new mail, ranks, indexes search). See PRD D54. Do this after step 3 is deployed.

1. Supabase → your project → **Integrations → Vault → Add new secret**: name `evok_cron_secret`, value = your `CRON_SECRET` from step 3.
2. Supabase → **SQL Editor**, run once (replace the URL if `APP_URL` is different):

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('evok-tick', '* * * * *', $job$
  select net.http_get(
    url := 'https://evok-web.vercel.app/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || s.decrypted_secret),
    timeout_milliseconds := 60000
  )
  from vault.decrypted_secrets s
  where s.name = 'evok_cron_secret';
$job$);
select cron.schedule('evok-cron-history-cleanup', '17 3 * * *', $job$
  delete from cron.job_run_details where end_time < now() - interval '7 days';
$job$);
```

3. Check it after two minutes (every row should be `200`):

```sql
select created, status_code from net._http_response order by created desc limit 5;
```

- **New domain later:** run `select cron.unschedule('evok-tick');`, then step 2 again with the new URL.
- **New `CRON_SECRET`:** update it in Vercel, redeploy, then edit `evok_cron_secret` in Vault. Nothing else changes.
- **Alternative:** Google Cloud Scheduler (needs a Google billing account): HTTP GET to `APP_URL/api/cron/tick`, frequency `* * * * *`, header `Authorization: Bearer <CRON_SECRET>`.

## Step 3 · App URL and secrets

Generate each secret separately in CMD (run the command three times, one per secret):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

| Variable | Value |
|---|---|
| `APP_URL` | Your Vercel URL, no trailing slash |
| `ENCRYPTION_KEY` | Output of the command. **Never change it later**: stored mail becomes unreadable |
| `SESSION_SECRET` | Output of the command |
| `CRON_SECRET` | Output of the command (also goes in Supabase Vault as `evok_cron_secret`, step 2e) |

## Step 4 · AI and feature keys

| Variable | Where | Without it |
|---|---|---|
| `OPENAI_API_KEY` | platform.openai.com → API keys. One key for ranking, drafts, search and voice (D55) | Mail shows in date order; search matches words only; no drafts or hold-to-talk |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Run once in `web\`: `npx web-push generate-vapid-keys`. Never change them later | No push notifications |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys: the project URL and a secret key (`sb_secret_…`). Also create the private bucket below | No profile photos (D60) |

**Profile photo bucket** (once): in Supabase → SQL Editor, run:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 200000, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
```

The bucket is private and has no access policies: only the server, with the secret key, can read or write it.

**Budget settings** for under $20/month: set a lower daily cap per user than the defaults, and raise it only after checking real usage in each provider's dashboard.

| Variable | Suggested beta value |
|---|---|
| `AI_DAILY_TOKEN_CAP` | `200000` |
| `AI_DAILY_AUDIO_SECONDS` | `600` |

Also set a monthly budget and email alerts in the OpenAI dashboard (Settings → Limits).

## Step 5 · Run the migrations (once, from your computer)

1. In `web\`, create `.env` from the example (it is git-ignored):

```bash
copy .env.example .env
```

2. Open `.env` in an editor and fill in at least `DATABASE_URL` and `MIGRATION_DATABASE_URL`.
3. Apply the migrations:

```bash
npm install
```

```bash
npm run db:migrate
```

Run this again after every update that adds a file to `web/drizzle/` (for example `0008_session_version.sql` for sign-out on every device), before or right after the deploy.

## Step 6 · Add the variables to Vercel

1. Vercel → project → **Settings → Environment Variables**.
2. Add every variable from steps 1–4 for the **Production** environment. Do **not** add `MIGRATION_DATABASE_URL`.
3. **Deployments** → latest → **Redeploy**.
4. Open `APP_URL/status`. Every **Required** row should show ✓ and "Ready for sign-in: Yes".

## Step 7 · Verify, milestone by milestone

| # | Check | How |
|---|---|---|
| M0 | `/status` says **Server OK** | Open `APP_URL/status` |
| M1 | Your real inbox appears | Sign in with a test user; the import counts conversations |
| M2 | Swipes show in Gmail | Swipe one card right: it is archived in Gmail. Swipe one left: it gets the Later label |
| M3 | New mail in under 60 s | Email yourself from another account; it appears without a reload |
| M4 | Ranking feels right | 8 of the top 10 cards deserve to be there |
| M5 | Voice reply | Reply to yourself by holding the mic |
| M6 | A second user works | Add a second test user and sign in from another browser |
| M7 | Search and push | Ask "when is my next flight?" and open a cited email; turn on notifications in Settings |

If a check fails, note which one and what you saw (and the time). Vercel → **Logs** shows server errors; Evok never logs email subjects, bodies or tokens.

## Step 8 · Alerts and backups (before real users)

**Get an email when sync breaks.** The every-minute tick answers with an error when an account fails or has to wait for the next run. While the tick runs from Supabase (D54), check failures with `select created, status_code from net._http_response where status_code <> 200 order by created desc limit 20;` in the SQL Editor. The email alert below works only if the tick runs on Google Cloud Scheduler (needs Google billing).

1. Google Cloud → **Logging → Logs Explorer**. Paste this query and click **Run query**:

```
resource.type="cloud_scheduler_job" AND resource.labels.job_id="evok-tick" AND severity>=ERROR
```

2. Click **Actions → Create log alert**. Name it `Evok tick failing`, set the time between notifications to **30 minutes**, and add an **email notification channel** with your address. Save.
3. To test it, change the job's `Authorization` header to a wrong value, wait two minutes for the email, then put the right value back.

In Vercel → **Logs**, search for `evok_alert` to see what failed: it shows only error names and counts, never email content.

**Backups (Supabase).** Check your plan under **Project Settings → Database → Backups**: daily backups and point-in-time recovery depend on the Supabase plan, so read the current plan page before launch. Before real users join:

1. Turn on daily backups (and point-in-time recovery if your plan offers it).
2. Restore one backup into a new, empty project to check that it works, then delete that project.
3. Keep a copy of `ENCRYPTION_KEY` in a password manager: a backup is useless without it, because email content is stored encrypted.

## Running locally (optional)

```bash
npm run dev
```

In a second CMD window, to stand in for Cloud Scheduler:

```bash
npm run cron:dev
```

Open http://localhost:3000/status.
