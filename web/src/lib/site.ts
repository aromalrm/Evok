// Public details for the landing page, privacy policy and terms (M12, PRD D45).
// Set OPERATOR_NAME and SUPPORT_EMAIL on Vercel; /status flags them when missing.

/** When the current privacy policy and terms took effect. Change it whenever either changes. */
export const LEGAL_EFFECTIVE_DATE = "20 December 2026";
export const GOVERNING_COUNTRY = "India";

export type SiteDetails = {
  /** The person who runs Evok, as named in the policies. */
  operator: string | null;
  /** Public contact for privacy, support and grievances. */
  supportEmail: string | null;
};

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function siteDetails(env: Record<string, string | undefined> = process.env): SiteDetails {
  const operator = env.OPERATOR_NAME?.trim() || null;
  const email = env.SUPPORT_EMAIL?.trim() || null;
  return { operator, supportEmail: email && EMAIL.test(email) ? email : null };
}
