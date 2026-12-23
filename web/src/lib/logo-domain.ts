/**
 * D68: which company a sender's logo comes from. "updates@mail.notion.so" → "notion.so".
 * Personal mailboxes (Gmail, Outlook, iCloud and the like) have no company logo: those senders
 * keep their initials. Shared by the app and the server, so both agree on the domain.
 */

const PERSONAL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "rocketmail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com",
  "gmx.de", "gmx.net", "web.de", "zoho.com", "zohomail.com", "mail.com", "yandex.com", "yandex.ru", "rediffmail.com",
  "qq.com", "163.com", "126.com", "hey.com", "fastmail.com", "tutanota.com", "tuta.io", "duck.com", "hushmail.com",
  "mail.ru", "inbox.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "btinternet.com", "orange.fr",
  "free.fr", "laposte.net", "libero.it", "t-online.de", "yahoo.co.in", "yahoo.co.uk", "outlook.in", "hotmail.co.uk",
]);

/** Country domains that sell names one level down: example.co.uk, example.com.au, example.co.in. */
const SECOND_LEVEL = /^(co|com|net|org|gov|ac|edu|ltd|plc)$/;

export function logoDomain(email: string | null | undefined): string | null {
  const at = email?.lastIndexOf("@") ?? -1;
  if (!email || at < 0) return null;
  const host = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  if (host.length > 253 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld)) return null;
  const keep = labels.length >= 3 && tld.length === 2 && SECOND_LEVEL.test(labels[labels.length - 2]) ? 3 : 2;
  const org = labels.slice(-keep).join(".");
  if (PERSONAL.has(org) || PERSONAL.has(host)) return null;
  return org;
}

/** The app's URL for a sender's logo, or null when the sender has none to look for. */
export const logoUrl = (email: string | null | undefined) => {
  const d = logoDomain(email);
  return d ? `/api/logo?d=${encodeURIComponent(d)}` : null;
};
