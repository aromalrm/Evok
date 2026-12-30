// D94: the visitor's answer to the cookie notice, kept on this device. Evok only sets essential
// cookies today (sign-in), so nothing changes either way; anything optional added later must check
// `cookieChoice() === "accepted"` first.
export type CookieChoice = "accepted" | "rejected";
export const COOKIE_KEY = "evok:cookies";

export function cookieChoice(): CookieChoice | null {
  try {
    const v = localStorage.getItem(COOKIE_KEY);
    return v === "accepted" || v === "rejected" ? v : null;
  } catch {
    return null;
  }
}

export function saveCookieChoice(choice: CookieChoice) {
  try {
    localStorage.setItem(COOKIE_KEY, choice);
  } catch {
    /* private mode: ask again next visit */
  }
}
