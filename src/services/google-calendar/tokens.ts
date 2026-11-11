import { db } from "@/db";
import { account } from "@/db/schema";
import { eq } from "drizzle-orm";
import { isMockMode, fetchWithMock } from "./transport";

/**
 * Refreshes OAuth2 access token for a specific database account record,
 * updates the database with the new token and expiration time, and returns the valid token.
 */
export async function refreshAccountToken(accountRecord: {
  id: string;
  refreshToken?: string | null;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
}): Promise<string | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  // If access token is still fresh (expires in > 60 seconds), reuse it
  if (
    accountRecord.accessToken &&
    accountRecord.accessTokenExpiresAt &&
    accountRecord.accessTokenExpiresAt.getTime() > Date.now() + 60 * 1000
  ) {
    return accountRecord.accessToken;
  }

  if (isMockMode()) {
    return accountRecord.accessToken || "mock-refreshed-token";
  }

  // Attempt refresh if refresh token and client credentials exist
  if (accountRecord.refreshToken && clientId && clientSecret) {
    try {
      const res = await fetchWithMock("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: accountRecord.refreshToken,
          grant_type: "refresh_token",
        }),
      });

      const data = await res.json();
      if (res.ok && data.access_token) {
        const expiresIn = Number(data.expires_in) || 3600;
        const newExpiresAt = new Date(Date.now() + expiresIn * 1000);

        try {
          await db
            .update(account)
            .set({
              accessToken: data.access_token,
              accessTokenExpiresAt: newExpiresAt,
              updatedAt: new Date(),
            })
            .where(eq(account.id, accountRecord.id));
        } catch (dbErr) {
          console.warn(
            "Could not persist refreshed Google token to DB:",
            dbErr,
          );
        }

        return data.access_token;
      } else {
        console.warn("Failed to refresh Google token:", data);
      }
    } catch (err) {
      console.warn("Error refreshing Google OAuth access token:", err);
    }
  }

  // Fallback to existing accessToken if refresh failed or not available
  return accountRecord.accessToken || null;
}

/**
 * Refreshes OAuth2 access token when live credentials are set,
 * or falls back to database Google account token if available.
 */
export async function getAccessToken(
  explicitToken?: string,
): Promise<string | null> {
  if (explicitToken) return explicitToken;
  if (process.env.GOOGLE_ACCESS_TOKEN) return process.env.GOOGLE_ACCESS_TOKEN;

  if (isMockMode()) {
    return "mock-access-token";
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

  if (clientId && clientSecret && refreshToken) {
    try {
      const res = await fetchWithMock("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
      });

      const data = await res.json();
      if (res.ok && data.access_token) {
        return data.access_token;
      }
      console.warn(`Token refresh failed: ${JSON.stringify(data)}`);
    } catch (err) {
      console.warn("Error refreshing Google OAuth access token:", err);
    }
  }

  return null;
}
