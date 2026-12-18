import { describe, expect, it } from "vitest";
import { checkConfig, configReady } from "@/lib/config-check";

const GOOD = {
  DATABASE_URL: "postgresql://postgres.ref:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
  GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "GOCSPX-secret",
  APP_URL: "https://evok.vercel.app",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  SESSION_SECRET: "s".repeat(40),
  CRON_SECRET: "c".repeat(20),
};

const status = (env: Record<string, string>) => Object.fromEntries(checkConfig(env).map((i) => [i.id, i.status]));

describe("checkConfig", () => {
  it("is ready with the required settings and leaves optional features off", () => {
    const items = checkConfig({ ...GOOD, VERCEL: "1" });
    expect(configReady(items)).toBe(true);
    expect(status(GOOD)).toMatchObject({ anthropic: "off", voyage: "off", pubsub: "off", vapid: "off", limits: "off" });
  });

  it("reports missing required settings and is not ready", () => {
    const items = checkConfig({});
    expect(configReady(items)).toBe(false);
    expect(items.filter((i) => i.required).every((i) => i.status === "missing")).toBe(true);
  });

  it("catches common format mistakes", () => {
    expect(
      status({
        ...GOOD,
        DATABASE_URL: "https://supabase.co",
        GOOGLE_CLIENT_ID: "not-a-client-id",
        APP_URL: "https://evok.vercel.app/",
        ENCRYPTION_KEY: "too-short",
        SESSION_SECRET: "short",
        CRON_SECRET: "short",
        ANTHROPIC_API_KEY: "sk-wrong",
        VAPID_PUBLIC_KEY: "only-one",
        AI_DAILY_TOKEN_CAP: "lots",
        GMAIL_PUBSUB_TOPIC: "gmail-push",
      }),
    ).toMatchObject({
      database: "invalid",
      google_oauth: "invalid",
      app_url: "invalid",
      encryption_key: "invalid",
      session_secret: "invalid",
      cron_secret: "invalid",
      anthropic: "invalid",
      vapid: "invalid",
      limits: "invalid",
      pubsub: "invalid",
    });
  });

  it("requires https for APP_URL on Vercel but allows http locally", () => {
    expect(status({ ...GOOD, APP_URL: "http://localhost:3000" }).app_url).toBe("ok");
    expect(status({ ...GOOD, APP_URL: "http://localhost:3000", VERCEL: "1" }).app_url).toBe("invalid");
  });

  it("accepts a complete optional setup", () => {
    const s = status({
      ...GOOD,
      GMAIL_PUBSUB_TOPIC: "projects/evok-prod/topics/gmail-push",
      PUBSUB_SERVICE_ACCOUNT: "evok-pubsub-push@evok-prod.iam.gserviceaccount.com",
      ANTHROPIC_API_KEY: "sk-ant-abc",
      DEEPGRAM_API_KEY: "dg",
      VOYAGE_API_KEY: "pa-x",
      VAPID_PUBLIC_KEY: "pub",
      VAPID_PRIVATE_KEY: "priv",
      AI_DAILY_TOKEN_CAP: "200000",
      APP_URL: "https://evokmail.com",
      OPERATOR_NAME: "Asha Rao",
      SUPPORT_EMAIL: "support@evokmail.com",
    });
    expect(Object.values(s).every((x) => x === "ok")).toBe(true);
  });

  it("never echoes a value in its output", () => {
    const secret = "sk-ant-SUPERSECRETVALUE";
    const out = JSON.stringify(checkConfig({ ...GOOD, ANTHROPIC_API_KEY: secret, SESSION_SECRET: "x" }));
    for (const value of [secret, GOOD.ENCRYPTION_KEY, GOOD.GOOGLE_CLIENT_SECRET, GOOD.DATABASE_URL, GOOD.CRON_SECRET]) {
      expect(out).not.toContain(value);
    }
  });
});
