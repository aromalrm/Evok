/**
 * Light / dark / system appearance (PRD D47). The choice is kept on this device only
 * (localStorage, not the account) and applied as `data-theme` on <html>, which the `dark:`
 * variant in globals.css follows. "system" follows the device setting, live.
 */

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export const THEME_KEY = "evok:theme";
export const THEME_CHOICES: ThemeChoice[] = ["system", "light", "dark"];
/** Browser bar colours, matching --background in globals.css. */
export const THEME_COLOR: Record<Theme, string> = { light: "#ffffff", dark: "#000000" };

export function parseChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  return choice === "system" ? (systemDark ? "dark" : "light") : choice;
}

/**
 * Runs in <head> before the first paint, so the page never flashes the wrong theme.
 * Kept tiny and dependency-free; it mirrors parseChoice and resolveTheme above.
 */
export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem("${THEME_KEY}");var d=c==="dark"||(c!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.dataset.theme=d?"dark":"light";r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

const systemQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

export function readChoice(): ThemeChoice {
  try {
    return parseChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

/** Applies a choice to the page and the browser bar colour. */
export function applyTheme(choice: ThemeChoice): Theme {
  const theme = resolveTheme(choice, systemQuery().matches);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  // With an explicit choice both theme-color tags take its colour; on "system" they go back to their media queries.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const media = meta.getAttribute("media") ?? "";
    meta.content = choice === "system" ? THEME_COLOR[media.includes("dark") ? "dark" : "light"] : THEME_COLOR[theme];
  });
  return theme;
}

export function saveChoice(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
  applyTheme(choice);
  window.dispatchEvent(new CustomEvent(THEME_EVENT));
}

export const THEME_EVENT = "evok:theme";

/** Keeps the page in step with the device setting while the choice is "system". Returns an unsubscribe. */
export function followSystem(): () => void {
  const query = systemQuery();
  const onChange = () => {
    if (readChoice() === "system") applyTheme("system");
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
