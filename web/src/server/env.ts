import "server-only";

export class ConfigError extends Error {}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new ConfigError(`Missing environment variable ${name}`);
  return value;
}

/** Public base URL of the app, used for the OAuth redirect URI. */
export function appUrl(requestUrl: string): string {
  return (process.env.APP_URL ?? new URL(requestUrl).origin).replace(/\/$/, "");
}
