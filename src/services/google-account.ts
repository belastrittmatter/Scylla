import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { account, type Account } from "@/db/schema";

/** The user's linked Google account row, or null when they have none. */
export async function getGoogleAccount(
  userId: string,
): Promise<Account | null> {
  const [googleAccount] = await db
    .select()
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "google")))
    .limit(1);
  return googleAccount ?? null;
}

export type GoogleAccessOptions = {
  accountRecord?: Account;
  accessToken?: string;
};

/** Options for Google-backed service calls so they run with the caller's own credentials. */
export async function getGoogleAccessOptions(
  userId: string,
): Promise<GoogleAccessOptions> {
  const googleAccount = await getGoogleAccount(userId);
  return {
    accountRecord: googleAccount ?? undefined,
    accessToken: googleAccount?.accessToken || undefined,
  };
}
