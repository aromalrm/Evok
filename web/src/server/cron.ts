import "server-only";
import { timingSafeEqual } from "node:crypto";
import { HttpError } from "./http";
import { ConfigError } from "./env";

/** Cron calls (Vercel Cron or Cloud Scheduler) must send `Authorization: Bearer <CRON_SECRET>`. */
export function requireCronSecret(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) throw new ConfigError("CRON_SECRET is missing or too short");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "unauthorized");
}
