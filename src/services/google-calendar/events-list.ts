import { toIsoString } from "./event-helpers";
import type { CalendarEventResult } from "./types";
import { refreshAccountToken, getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";
import { validTimeZone, zonedMidnight } from "@/utils/zoned-midnight";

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

  if (!token) {
    console.warn(
      "Google Calendar API access token not available for listEvents",
    );
    return [];
  }

  const fetchEvents = async (authToken: string) => {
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
    let res = await fetchEvents(token);

    // If token expired (401) and we have an accountRecord with refreshToken, attempt refresh and retry once
    if (res.status === 401 && options?.accountRecord?.refreshToken) {
      const refreshedToken = await refreshAccountToken({
        ...options.accountRecord,
        accessTokenExpiresAt: new Date(0), // force token refresh
      });
      if (refreshedToken && refreshedToken !== token) {
        token = refreshedToken;
        res = await fetchEvents(token);
      }
    }

    if (!res.ok) {
      console.warn("Google Calendar listEvents failed:", await res.text());
      return [];
    }

    const data = await res.json();
    const items = (data.items || []) as Array<Record<string, unknown>>;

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
    return [];
  }
}
