import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { pushSubscriptions, users } from "@/db/schema";
import { HttpError } from "./http";

/** What a notification says. Built from the ranking; sent encrypted to the browser's push service. */
export type Notice = { threadId: string; title: string; body: string };

/** Delivers one encrypted push message. Rejects with { statusCode } on push-service errors. */
export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;

export type Notifier = (userId: string, notice: Notice) => Promise<number>;

/** Default threshold when the user turns notifications on: "High" in the app. */
export const DEFAULT_THRESHOLD = 80;
/** Only mail this recent notifies (a backlog ranked late is not news). */
export const NOTIFY_MAX_AGE_MS = 2 * 3_600_000;

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

/** web-push with our VAPID keys, or null when they are not set (notifications then stay off). */
export async function pushSendFromEnv(): Promise<PushSend | null> {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
  if (!pub || !priv) return null;
  const subject = process.env.VAPID_SUBJECT || process.env.APP_URL || "mailto:admin@example.com";
  const webpush = await import("web-push");
  return (sub, payload) =>
    webpush.sendNotification(sub, payload, {
      vapidDetails: { subject, publicKey: pub, privateKey: priv },
      TTL: 3600,
      urgency: "high",
    });
}

/** Sends to every browser the user subscribed. Gone subscriptions (404/410) are deleted. */
export function notifier(db: Db, send: PushSend | null): Notifier | null {
  if (!send) return null;
  return async (userId, notice) => {
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    let delivered = 0;
    for (const s of subs) {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(notice));
        delivered++;
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
        else console.error("push failed", status ?? (err as Error)?.name);
      }
    }
    return delivered;
  };
}

export async function notifyThreshold(db: Db, userId: string): Promise<number | null> {
  const [row] = await db.select({ t: users.notifyThreshold }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.t ?? null;
}

const SUGGESTED: Record<string, string> = { action: "take action", reply: "reply", fyi: "read", promo: "skim" };

/** Title: sender. Body: summary (or subject), due date, and the suggested action (PRD F7). */
export function buildNotice(
  threadId: string,
  r: { from: { name: string | null; email: string | null }; subject: string | null; summary: string | null; dueDate: string | null; category: string; needsReply: boolean },
): Notice {
  const action = r.needsReply ? "reply" : SUGGESTED[r.category] ?? "read";
  const due = r.dueDate ? ` · Due ${new Date(`${r.dueDate}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" })}` : "";
  return {
    threadId,
    title: (r.from.name ?? r.from.email ?? "New email").slice(0, 80),
    body: `${(r.summary || r.subject || "(no subject)").slice(0, 200)}\nSuggested: ${action}${due}`,
  };
}

// --- subscriptions -------------------------------------------------------------------

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/**
 * The browser push services (Chrome/Android, Firefox, Safari, Edge). The server sends a request
 * to the endpoint for every notification, so any other host is refused: a made-up endpoint
 * would turn notifications into requests to an address of the sender's choosing.
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const PUSH_HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com"];

export function isPushServiceUrl(url: URL): boolean {
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((s) => host.endsWith(s));
}

export function parseSubscription(body: unknown): { endpoint: string; p256dh: string; auth: string } {
  const b = (body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  let url: URL;
  try {
    url = new URL(String(b.endpoint));
  } catch {
    throw new HttpError(400, "invalid_subscription");
  }
  const { p256dh, auth } = b.keys ?? {};
  if (
    !isPushServiceUrl(url) ||
    url.href.length > 1000 ||
    typeof p256dh !== "string" || !B64URL.test(p256dh) || p256dh.length > 200 ||
    typeof auth !== "string" || !B64URL.test(auth) || auth.length > 100
  ) {
    throw new HttpError(400, "invalid_subscription");
  }
  return { endpoint: url.href, p256dh, auth };
}

/** Saves this browser for the user; a browser that was another user's moves to this one. */
export async function saveSubscription(db: Db, userId: string, sub: { endpoint: string; p256dh: string; auth: string }) {
  await db
    .insert(pushSubscriptions)
    .values({ userId, ...sub })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: sub.p256dh, auth: sub.auth } });
}
