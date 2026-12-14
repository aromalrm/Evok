import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, users, type Account } from "@/db/schema";
import { forgetAccessToken } from "./accounts";
import { decrypt } from "./crypto";
import type { GmailClient } from "./google/gmail";
import { revokeToken } from "./google/oauth";
import { HttpError } from "./http";

export function parseDeleteInput(body: unknown): void {
  if (!body || typeof body !== "object" || (body as { confirm?: unknown }).confirm !== "delete") {
    throw new HttpError(400, "confirmation_required");
  }
}

/**
 * PRD: "Account deletion removes all data and revokes Google access." Push notifications are
 * stopped and the Google grant revoked first (best effort: a Google outage must not keep the
 * user's data here), then the user row is deleted and every table cascades from it.
 */
export async function deleteAccount(
  db: Db,
  userId: string,
  gmailFor: (account: Account) => GmailClient,
  f: typeof fetch = fetch,
): Promise<{ deleted: true; googleRevoked: boolean }> {
  const owned = await db.select().from(accounts).where(eq(accounts.userId, userId));
  let googleRevoked = true;
  for (const account of owned) {
    try {
      await gmailFor(account).stopWatch();
    } catch (err) {
      console.error("gmail stop failed during deletion", (err as Error)?.name);
    }
    try {
      if (!(await revokeToken(decrypt(account.refreshTokenEnc), f))) googleRevoked = false;
    } catch (err) {
      googleRevoked = false;
      console.error("google revoke failed during deletion", (err as Error)?.name);
    }
    forgetAccessToken(account.id);
  }
  const removed = await db.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
  if (removed.length === 0) throw new HttpError(404, "account_not_found");
  return { deleted: true, googleRevoked };
}
