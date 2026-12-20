import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { checkConfig } from "@/lib/config-check";
import { contentSecurityPolicy, securityHeaders } from "@/lib/security-headers";
import { siteDetails } from "@/lib/site";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";

const saved = { ...process.env };
afterEach(() => {
  process.env.OPERATOR_NAME = saved.OPERATOR_NAME;
  process.env.SUPPORT_EMAIL = saved.SUPPORT_EMAIL;
  if (saved.OPERATOR_NAME === undefined) delete process.env.OPERATOR_NAME;
  if (saved.SUPPORT_EMAIL === undefined) delete process.env.SUPPORT_EMAIL;
});

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("site details (M12)", () => {
  it("reads the operator and a valid support email, nothing else", () => {
    expect(siteDetails({ OPERATOR_NAME: " Asha Rao ", SUPPORT_EMAIL: "support@evok.example" })).toEqual({ operator: "Asha Rao", supportEmail: "support@evok.example" });
    expect(siteDetails({ SUPPORT_EMAIL: "not an email" })).toEqual({ operator: null, supportEmail: null });
  });
});

describe("privacy policy and terms (M12)", () => {
  it("the privacy policy carries Google's Limited Use statement, the scopes and the operator's contact", () => {
    process.env.OPERATOR_NAME = "Asha Rao";
    process.env.SUPPORT_EMAIL = "support@evok.example";
    const html = renderToStaticMarkup(PrivacyPage());
    const t = text(html);
    expect(t).toContain(
      "Evok's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
    expect(html).toContain('href="https://developers.google.com/terms/api-services-user-data-policy"');
    expect(t).toContain("gmail.modify");
    expect(t).toContain("Asha Rao");
    expect(html).toContain('href="mailto:support@evok.example"');
    for (const provider of ["OpenAI", "Supabase", "Vercel"]) expect(t).toContain(provider);
    // D55: OpenAI replaced these; the policy must not name processors Evok no longer uses.
    for (const old of ["Anthropic", "Voyage", "Deepgram"]) expect(t).not.toContain(old);
    expect(t).toMatch(/never use it to train AI models/);
    // Google Workspace API rule: no training of generalized AI/ML models on Workspace data.
    expect(t).toContain("does not use data received from Google Workspace APIs, including Gmail, to develop, improve or train generalized or non-personalized AI or machine-learning models");
  });

  it("still reads sensibly before the details are set", () => {
    delete process.env.OPERATOR_NAME;
    delete process.env.SUPPORT_EMAIL;
    const t = text(renderToStaticMarkup(PrivacyPage()));
    expect(t).toContain("the developer of Evok");
    expect(t).not.toContain("undefined");
    expect(t).not.toContain("null");
  });

  it("the terms name India's law, the AI caveat and link the privacy policy", () => {
    process.env.OPERATOR_NAME = "Asha Rao";
    const html = renderToStaticMarkup(TermsPage());
    const t = text(html);
    expect(t).toContain("governed by the laws of India");
    expect(t).toContain("Read every draft before you send it");
    expect(html).toContain('href="/privacy"');
  });
});

describe("security headers (M12)", () => {
  it("forbid framing and plugins, and allow eval only in development", () => {
    const prod = contentSecurityPolicy();
    expect(prod).toContain("frame-ancestors 'none'");
    expect(prod).toContain("object-src 'none'");
    expect(prod).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy(true)).toContain("'unsafe-eval'");
    const names = securityHeaders().map((h) => h.key);
    for (const h of ["Content-Security-Policy", "Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"]) {
      expect(names).toContain(h);
    }
  });

  it("keep email images and the microphone working", () => {
    expect(contentSecurityPolicy()).toMatch(/img-src [^;]*https:/);
    expect(securityHeaders().find((h) => h.key === "Permissions-Policy")!.value).toContain("microphone=(self)");
  });
});

describe("launch checklist on /status (M12)", () => {
  const launch = (env: Record<string, string>) => checkConfig(env).filter((i) => i.step === 5);

  it("flags missing launch details without blocking the beta", () => {
    const items = launch({ APP_URL: "https://evok-abc.vercel.app" });
    expect(items.map((i) => [i.id, i.status, i.required])).toEqual([
      ["operator", "missing", false],
      ["support_email", "missing", false],
      ["custom_domain", "missing", false],
    ]);
  });

  it("passes with a name, an email and an own domain, and never echoes the values", () => {
    const items = launch({ APP_URL: "https://evokmail.com", OPERATOR_NAME: "Asha Rao", SUPPORT_EMAIL: "support@evokmail.com" });
    expect(items.every((i) => i.status === "ok")).toBe(true);
    expect(JSON.stringify(items)).not.toContain("Asha");
    expect(JSON.stringify(items)).not.toContain("support@evokmail.com");
    expect(launch({ SUPPORT_EMAIL: "nope" }).find((i) => i.id === "support_email")!.status).toBe("invalid");
  });
});
