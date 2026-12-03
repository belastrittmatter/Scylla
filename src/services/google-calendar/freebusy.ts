import { account } from "@/db/schema";
import type { FreeBusyInterval } from "./types";
import { refreshAccountToken, getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";

/**
 * Queries free/busy calendars across a set of email addresses for a date range.
 */
export async function getFreeBusy(
  emails: string[],
  start: Date,
  end: Date,
  accessTokenOrOptions?:
    | string
    | { accountRecord?: typeof account.$inferSelect; accessToken?: string },
  optionalAccountRecord?: typeof account.$inferSelect,
): Promise<Record<string, FreeBusyInterval[]>> {
  const options =
    typeof accessTokenOrOptions === "object" && accessTokenOrOptions !== null
      ? accessTokenOrOptions
      : {
          accessToken:
            typeof accessTokenOrOptions === "string"
              ? accessTokenOrOptions
              : undefined,
          accountRecord: optionalAccountRecord,
        };

  const timeMin = start.toISOString();
  const timeMax = end.toISOString();
  let token = options.accountRecord
    ? await refreshAccountToken(options.accountRecord)
    : await getAccessToken(options.accessToken);

  if (!token || emails.length === 0) {
    if (!token && emails.length > 0) {
      console.warn(
        "Google Calendar API access token not available for getFreeBusy",
      );
    }
    const emptyEntries: Record<string, FreeBusyInterval[]> = {};
    for (const email of emails) {
      emptyEntries[email] = [];
    }
    return emptyEntries;
  }

  const fetchFreeBusy = (authToken: string) =>
    fetchWithMock("https://www.googleapis.com/calendar/v3/freeBusy", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        timeMin,
        timeMax,
        items: emails.map((id) => ({ id })),
      }),
    });

  try {
    let res = await fetchFreeBusy(token);

    if (res.status === 401 && options.accountRecord?.refreshToken) {
      const refreshedToken = await refreshAccountToken({
        ...options.accountRecord,
        accessTokenExpiresAt: new Date(0),
      });
      if (refreshedToken && refreshedToken !== token) {
        token = refreshedToken;
        res = await fetchFreeBusy(token);
      }
    }

    const data = await res.json();
    if (!res.ok) {
      console.warn("Failed to query Google Calendar freeBusy:", data);
      const emptyEntries: Record<string, FreeBusyInterval[]> = {};
      for (const email of emails) {
        emptyEntries[email] = [];
      }
      return emptyEntries;
    }

    const entries: Record<string, FreeBusyInterval[]> = {};
    for (const email of emails) {
      entries[email] = (data.calendars?.[email]?.busy || []).map(
        (interval: { start: string; end: string }) => ({
          start: interval.start,
          end: interval.end,
        }),
      );
    }
    return entries;
  } catch (err) {
    console.warn("Error calling Google Calendar freeBusy API:", err);
    const emptyEntries: Record<string, FreeBusyInterval[]> = {};
    for (const email of emails) {
      emptyEntries[email] = [];
    }
    return emptyEntries;
  }
}
