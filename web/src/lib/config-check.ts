// Checks the server's environment variables for the go-live guide (docs/DEPLOY.md).
// Reports presence and format only: never a value, a length or any part of a secret.

export type ConfigStatus = "ok" | "missing" | "invalid" | "off";

export type ConfigItem = {
  /** DEPLOY.md step this belongs to. */
  step: number;
  id: string;
  label: string;
  /** Required items make the app unusable when missing; optional ones turn a feature off. */
  required: boolean;
  status: ConfigStatus;
  /** What to fix, in plain words. Empty when ok. */
  hint: string;
};

type Env = Record<string, string | undefined>;

const isUrl = (v: string, protocols: string[]) => {
  try {
    return protocols.includes(new URL(v).protocol);
  } catch {
    return false;
  }
};

function base64Bytes(v: string): number {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return -1;
  return Math.floor((v.replace(/=+$/, "").length * 3) / 4);
}

function item(step: number, id: string, label: string, required: boolean, status: ConfigStatus, hint: string): ConfigItem {
  return { step, id, label, required, status, hint: status === "ok" ? "" : hint };
}

/** One check per setting, or per pair of settings that only work together. */
export function checkConfig(env: Env): ConfigItem[] {
  const has = (k: string) => !!env[k]?.trim();
  const v = (k: string) => env[k]?.trim() ?? "";
  const onVercel = env.VERCEL === "1";
  const items: ConfigItem[] = [];

  // Step 1: Supabase
  items.push(
    item(1, "database", "Database (DATABASE_URL)", true,
      !has("DATABASE_URL") ? "missing" : isUrl(v("DATABASE_URL"), ["postgres:", "postgresql:"]) ? "ok" : "invalid",
      "Paste Supabase's transaction pooler URL (port 6543), starting postgresql://"),
  );

  // Step 2: Google Cloud
  items.push(
    item(2, "google_oauth", "Google sign-in (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)", true,
      !has("GOOGLE_CLIENT_ID") || !has("GOOGLE_CLIENT_SECRET")
        ? "missing"
        : v("GOOGLE_CLIENT_ID").endsWith(".apps.googleusercontent.com") ? "ok" : "invalid",
      "Create a Web application OAuth client; the client ID ends in .apps.googleusercontent.com"),
  );
  const topicOk = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/.test(v("GMAIL_PUBSUB_TOPIC"));
  const saOk = /^[^@\s]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(v("PUBSUB_SERVICE_ACCOUNT"));
  items.push(
    item(2, "pubsub", "Gmail push (GMAIL_PUBSUB_TOPIC, PUBSUB_SERVICE_ACCOUNT)", false,
      !has("GMAIL_PUBSUB_TOPIC") && !has("PUBSUB_SERVICE_ACCOUNT") ? "off" : topicOk && saOk ? "ok" : "invalid",
      !has("GMAIL_PUBSUB_TOPIC") && !has("PUBSUB_SERVICE_ACCOUNT")
        ? "Optional: without it, new mail arrives on the next tick instead of instantly"
        : "Set both: topic as projects/ID/topics/NAME, service account as NAME@ID.iam.gserviceaccount.com"),
  );

  // Step 3: app URL and secrets
  const url = v("APP_URL");
  items.push(
    item(3, "app_url", "App URL (APP_URL)", true,
      !url ? "missing" : !isUrl(url, onVercel ? ["https:"] : ["https:", "http:"]) || url.endsWith("/") ? "invalid" : "ok",
      onVercel ? "Use your https://… Vercel address with no trailing slash" : "Use http://localhost:3000 locally, with no trailing slash"),
  );
  items.push(
    item(3, "encryption_key", "Encryption key (ENCRYPTION_KEY)", true,
      !has("ENCRYPTION_KEY") ? "missing" : base64Bytes(v("ENCRYPTION_KEY")) === 32 ? "ok" : "invalid",
      "Must be 32 random bytes in base64; generate it with the command in DEPLOY.md"),
  );
  items.push(
    item(3, "session_secret", "Session secret (SESSION_SECRET)", true,
      !has("SESSION_SECRET") ? "missing" : v("SESSION_SECRET").length >= 32 ? "ok" : "invalid",
      "Use at least 32 random characters"),
  );
  items.push(
    item(3, "cron_secret", "Cron secret (CRON_SECRET)", true,
      !has("CRON_SECRET") ? "missing" : v("CRON_SECRET").length >= 16 ? "ok" : "invalid",
      "Use at least 16 random characters; Cloud Scheduler sends it to /api/cron/tick"),
  );

  // Step 4: AI and feature keys
  items.push(
    item(4, "anthropic", "AI ranking, drafts, answers (ANTHROPIC_API_KEY)", false,
      !has("ANTHROPIC_API_KEY") ? "off" : v("ANTHROPIC_API_KEY").startsWith("sk-ant-") ? "ok" : "invalid",
      !has("ANTHROPIC_API_KEY") ? "Optional: without it, mail shows in date order and drafting is off" : "Anthropic keys start with sk-ant-"),
  );
  items.push(item(4, "deepgram", "Hold-to-talk (DEEPGRAM_API_KEY)", false, has("DEEPGRAM_API_KEY") ? "ok" : "off", "Optional: without it, typed replies still work"));
  items.push(item(4, "voyage", "Meaning-based search (VOYAGE_API_KEY)", false, has("VOYAGE_API_KEY") ? "ok" : "off", "Optional: without it, search matches words only"));
  items.push(
    item(4, "vapid", "Push notifications (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)", false,
      !has("VAPID_PUBLIC_KEY") && !has("VAPID_PRIVATE_KEY") ? "off" : has("VAPID_PUBLIC_KEY") && has("VAPID_PRIVATE_KEY") ? "ok" : "invalid",
      !has("VAPID_PUBLIC_KEY") && !has("VAPID_PRIVATE_KEY") ? "Optional: generate a pair with npx web-push generate-vapid-keys" : "Set both keys from the same generated pair"),
  );
  const caps = ["AI_DAILY_TOKEN_CAP", "AI_DAILY_AUDIO_SECONDS"].filter(has);
  items.push(
    item(4, "limits", "Daily AI limits (AI_DAILY_TOKEN_CAP, AI_DAILY_AUDIO_SECONDS)", false,
      caps.length === 0 ? "off" : caps.every((k) => /^\d+$/.test(v(k)) && Number(v(k)) > 0) ? "ok" : "invalid",
      caps.length === 0 ? "Optional: defaults apply; DEPLOY.md suggests lower caps for a small budget" : "Use whole positive numbers"),
  );

  // Step 5: public launch (docs/LAUNCH.md). Not needed for the private beta.
  items.push(
    item(5, "operator", "Your name in the policies (OPERATOR_NAME)", false, has("OPERATOR_NAME") ? "ok" : "missing",
      "Needed for public launch: your full name as it should appear in the privacy policy and terms"),
  );
  items.push(
    item(5, "support_email", "Support email (SUPPORT_EMAIL)", false,
      !has("SUPPORT_EMAIL") ? "missing" : /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v("SUPPORT_EMAIL")) ? "ok" : "invalid",
      "Needed for public launch: a public address for privacy and support, e.g. support@ on your domain"),
  );
  const appHost = (() => {
    try {
      return new URL(v("APP_URL")).hostname;
    } catch {
      return "";
    }
  })();
  items.push(
    item(5, "custom_domain", "Your own domain (APP_URL)", false,
      appHost && !appHost.endsWith(".vercel.app") && appHost !== "localhost" ? "ok" : "missing",
      "Needed for Google verification: connect a domain you own in Vercel, then set APP_URL to it"),
  );
  return items;
}

/** Ready to sign in: every required item is ok. */
export const configReady = (items: ConfigItem[]) => items.every((i) => !i.required || i.status === "ok");
