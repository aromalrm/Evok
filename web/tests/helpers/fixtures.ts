import type { Db } from "@/db";
import { accounts, users } from "@/db/schema";
import { encrypt } from "@/server/crypto";

export async function createUser(db: Db, email: string) {
  const [user] = await db.insert(users).values({ email, name: email.split("@")[0] }).returning();
  const [account] = await db
    .insert(accounts)
    .values({ userId: user.id, googleSub: `sub-${email}`, email, refreshTokenEnc: encrypt(`refresh-${email}`) })
    .returning();
  return { user, account };
}

/** Connects another Gmail account to an existing user (M10). */
export async function addAccount(db: Db, userId: string, email: string) {
  const [account] = await db
    .insert(accounts)
    .values({ userId, googleSub: `sub-${email}`, email, refreshTokenEnc: encrypt(`refresh-${email}`) })
    .returning();
  return account;
}
