import { toIsoString } from "./event-helpers";
import type { CalendarEventResult } from "./types";
import { refreshAccountToken, getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";
import { validTimeZone, zonedMidnight } from "@/utils/zoned-midnight";

// A partial list is never returned: the reconciler would cancel bookings on unfetched pages.
const MAX_PAGES = 50;

/**
 * Lists events from Google Calendar.
 */
export async function listEvents(
  calendarId: string = "primary",
  options?: {
    accessToken?: string;
    accountRecord?: {
      id: string;
      refreshToken?: string | null;
      accessToken?: string | null;
      accessTokenExpiresAt?: Date | null;
    };
    timeMin?: Date | string;
    timeMax?: Date | string;
    maxResults?: number;
    singleEvents?: boolean;
    orderBy?: string;
    showDeleted?: boolean;
  },
): Promise<CalendarEventResult[]> {
  // All-day dates are local to the calendar; Google reports its zone on each page.
  let calendarZone = "UTC";
  let token = options?.accountRecord
    ? await refreshAccountToken(options.accountRecord)
    : await getAccessToken(options?.accessToken);

  // Throw instead of returning []: callers would read an empty list as "every event was deleted".
  if (!token) {
    throw new Error(
      "Google Calendar API access token is required for listEvents",
    );
  }

  const fetchEvents = async (authToken: string, pageToken?: string) => {
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    );

    if (options?.timeMin) {
      url.searchParams.set("timeMin", toIsoString(options.timeMin));
    }
    if (options?.timeMax) {
      url.searchParams.set("timeMax", toIsoString(options.timeMax));
    }
    url.searchParams.set("maxResults", String(options?.maxResults ?? 100));
    url.searchParams.set("singleEvents", String(options?.singleEvents ?? true));
    url.searchParams.set("orderBy", options?.orderBy ?? "startTime");
    if (options?.showDeleted) {
      url.searchParams.set("showDeleted", "true");
    }
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await fetchWithMock(url.toString(), {
      headers: {
        Authorization: `Bearer ${authToken}`,
        Accept: "application/json",
      },
    });
    if (res.ok) {
      const page = (await res.clone().json()) as { timeZone?: unknown };
      calendarZone = validTimeZone(page.timeZone);
    }
    return res;
  };

  try {
    const items: Array<Record<string, unknown>> = [];
    let pageToken: string | undefined;
    const seenTokens = new Set<string>();
    let pages = 0;
    do {
      if (pageToken) {
        if (seenTokens.has(pageToken) || pages >= MAX_PAGES) {
          throw new Error(
            `Google Calendar listEvents pagination aborted after ${pages} pages`,
          );
        }
        seenTokens.add(pageToken);
      }
      pages++;
      let res = await fetchEvents(token, pageToken);

      // If token expired (401) and we have an accountRecord with refreshToken, attempt refresh and retry once
      if (res.status === 401 && options?.accountRecord?.refreshToken) {
        const refreshedToken = await refreshAccountToken({
          ...options.accountRecord,
          accessTokenExpiresAt: new Date(0), // force token refresh
        });
        if (refreshedToken && refreshedToken !== token) {
          token = refreshedToken;
          res = await fetchEvents(token, pageToken);
        }
      }

      if (!res.ok) {
        console.warn(
          "Google Calendar listEvents error body:",
          await res.text(),
        );
        throw new Error(
          `Google Calendar listEvents failed with HTTP ${res.status}`,
        );
      }

      const data = (await res.json()) as {
        items?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      };
      items.push(...(data.items || []));
      pageToken = data.nextPageToken;
    } while (pageToken);

    return items.map((item) => {
      const startObj = item.start as
        { dateTime?: string; date?: string } | undefined;
      const endObj = item.end as
        { dateTime?: string; date?: string } | undefined;
      const confData = item.conferenceData as
        { entryPoints?: Array<{ uri?: string }> } | undefined;

      const meetingUrl =
        (item.hangoutLink ? String(item.hangoutLink) : undefined) ||
        confData?.entryPoints?.[0]?.uri;

      const isAllDay = Boolean(!startObj?.dateTime && startObj?.date);
      const startIso = startObj?.dateTime
        ? new Date(startObj.dateTime).toISOString()
        : startObj?.date
          ? zonedMidnight(startObj.date, calendarZone).toISOString()
          : "";
      const endIso = endObj?.dateTime
        ? new Date(endObj.dateTime).toISOString()
        : endObj?.date
          ? zonedMidnight(endObj.date, calendarZone).toISOString() // end.date is exclusive
          : "";

      const attendeesRaw = (item.attendees || []) as Array<
        Record<string, unknown>
      >;

      return {
        id: String(item.id || ""),
        status: String(item.status || "confirmed"),
        summary: item.summary ? String(item.summary) : undefined,
        description: item.description ? String(item.description) : undefined,
        location: item.location ? String(item.location) : undefined,
        meetingUrl: meetingUrl || undefined,
        hangoutsLink: item.hangoutLink ? String(item.hangoutLink) : undefined,
        htmlLink: item.htmlLink ? String(item.htmlLink) : undefined,
        transparency: item.transparency ? String(item.transparency) : undefined,
        eventType: item.eventType ? String(item.eventType) : undefined,
        isAllDay,
        start: { dateTime: startIso },
        end: { dateTime: endIso },
        attendees: attendeesRaw.map((a) => ({
          email: String(a.email || ""),
          name: a.displayName ? String(a.displayName) : undefined,
          responseStatus: a.responseStatus
            ? String(a.responseStatus)
            : undefined,
          resource: Boolean(a.resource),
        })),
      };
    });
  } catch (err) {
    console.warn("Error calling Google Calendar listEvents:", err);
    throw err;
  }
}
