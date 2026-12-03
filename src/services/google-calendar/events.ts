import { CalendarEventTracker } from "@/utils/calendar-event-tracker";
import {
  GoogleApiError,
  googleApiError,
  googleErrorReason,
  normalizeAttendees,
  toIsoString,
} from "./event-helpers";
import type {
  CreateEventInput,
  UpdateEventInput,
  CalendarEventResult,
  DeleteEventResult,
  GoogleEventSummary,
} from "./types";
import { getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";

/**
 * Returns event IDs tracked during the current session for automated teardown.
 */
export function getTrackedEventIds(): string[] {
  return CalendarEventTracker.getTracked();
}

/**
 * Registers an event ID into the active test tracking set.
 */
export function trackEvent(eventId: string): void {
  CalendarEventTracker.track(eventId);
}

/**
 * Clears the active event tracking registry.
 */
export function clearTrackedEvents(): void {
  CalendarEventTracker.clear();
}

/**
 * Deletes all tracked events from Google Calendar and clears the registry.
 */
export async function cleanupTrackedEvents(
  calendarId = "primary",
  token?: string,
): Promise<{ deleted: string[]; failed: string[] }> {
  return CalendarEventTracker.cleanupAll((id) =>
    deleteEvent(id, calendarId, token),
  );
}

/**
 * Creates an event on Google Calendar with optional Meet conference link.
 */
export async function createEvent(
  payload: CreateEventInput,
  accessToken?: string,
): Promise<CalendarEventResult> {
  const summary = payload.summary || payload.title || "Scheduled Meeting";
  const startIso = toIsoString(payload.start);
  const endIso = toIsoString(payload.end);
  const calendarId = payload.calendarId || "primary";
  const attendees = normalizeAttendees(payload.attendees, payload.roomEmail);
  const token = await getAccessToken(accessToken || payload.accessToken);

  if (!token) {
    throw new Error(
      "Google Calendar API access token is required to create an event",
    );
  }

  const gcalPayload: Record<string, unknown> = {
    summary,
    description: payload.description,
    start: { dateTime: startIso },
    end: { dateTime: endIso },
    attendees: attendees.map((a) => ({
      email: a.email,
      displayName: a.name,
      resource: a.resource,
    })),
  };

  if (payload.conference !== false) {
    gcalPayload.conferenceData = {
      createRequest: {
        requestId: `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
        conferenceSolutionKey: { type: "hangoutsMeet" },
      },
    };
  }

  const res = await fetchWithMock(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId,
    )}/events?conferenceDataVersion=1`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(gcalPayload),
    },
  );

  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data?.error?.message || JSON.stringify(data);
    throw new Error(`Google Calendar createEvent failed: ${errorMsg}`);
  }

  const meetingUrl =
    data.hangoutLink || data.conferenceData?.entryPoints?.[0]?.uri;

  const result: CalendarEventResult = {
    id: String(data.id || ""),
    status: String(data.status || "confirmed"),
    summary: data.summary ? String(data.summary) : undefined,
    description: data.description ? String(data.description) : undefined,
    meetingUrl: meetingUrl || undefined,
    hangoutsLink: data.hangoutLink ? String(data.hangoutLink) : undefined,
    htmlLink: data.htmlLink ? String(data.htmlLink) : undefined,
    start: { dateTime: data.start?.dateTime || startIso },
    end: { dateTime: data.end?.dateTime || endIso },
    attendees: ((data.attendees || []) as Array<Record<string, unknown>>).map(
      (a) => ({
        email: String(a.email || ""),
        name: a.displayName ? String(a.displayName) : undefined,
        responseStatus: a.responseStatus ? String(a.responseStatus) : undefined,
        resource: Boolean(a.resource),
      }),
    ),
    roomEmail: payload.roomEmail,
  };

  CalendarEventTracker.track(result.id);
  return result;
}

/**
 * Updates an existing Google Calendar event.
 */
export async function updateEvent(
  eventId: string,
  payload: UpdateEventInput,
  accessToken?: string,
): Promise<CalendarEventResult> {
  const calendarId = payload.calendarId || "primary";
  const token = await getAccessToken(accessToken || payload.accessToken);

  if (!token) {
    throw new Error(
      "Google Calendar API access token is required to update an event",
    );
  }

  const gcalPayload: Record<string, unknown> = {};

  if (payload.summary || payload.title) {
    gcalPayload.summary = payload.summary || payload.title;
  }
  if (payload.description !== undefined) {
    gcalPayload.description = payload.description;
  }
  if (payload.start) {
    gcalPayload.start = { dateTime: toIsoString(payload.start) };
  }
  if (payload.end) {
    gcalPayload.end = { dateTime: toIsoString(payload.end) };
  }
  if (payload.attendees) {
    gcalPayload.attendees = normalizeAttendees(
      payload.attendees,
      payload.roomEmail,
    ).map((a) => ({
      email: a.email,
      displayName: a.name,
      resource: a.resource,
    }));
  } else if (payload.roomEmail) {
    // PATCH replaces the attendee list, so keep the event's guests and swap only the room.
    const existingRes = await fetchWithMock(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        calendarId,
      )}/events/${encodeURIComponent(eventId)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
    );
    if (!existingRes.ok) {
      throw await googleApiError(
        "Google Calendar updateEvent failed to load attendees",
        existingRes,
      );
    }
    const existing = (await existingRes.json()) as {
      attendees?: Array<{ email: string; resource?: boolean }>;
    };
    gcalPayload.attendees = [
      ...(existing.attendees || []).filter((a) => !a.resource),
      { email: payload.roomEmail, resource: true },
    ];
  }

  const res = await fetchWithMock(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId,
    )}/events/${encodeURIComponent(eventId)}?conferenceDataVersion=1`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(gcalPayload),
    },
  );

  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data?.error?.message || JSON.stringify(data);
    throw new GoogleApiError(
      `Google Calendar updateEvent failed: ${errorMsg}`,
      res.status,
      googleErrorReason(data),
    );
  }

  const meetingUrl =
    data.hangoutLink || data.conferenceData?.entryPoints?.[0]?.uri;

  return {
    id: String(data.id || ""),
    status: String(data.status || "confirmed"),
    summary: data.summary ? String(data.summary) : undefined,
    description: data.description ? String(data.description) : undefined,
    meetingUrl: meetingUrl || undefined,
    hangoutsLink: data.hangoutLink ? String(data.hangoutLink) : undefined,
    htmlLink: data.htmlLink ? String(data.htmlLink) : undefined,
    start: { dateTime: data.start?.dateTime || "" },
    end: { dateTime: data.end?.dateTime || "" },
    attendees: ((data.attendees || []) as Array<Record<string, unknown>>).map(
      (a) => ({
        email: String(a.email || ""),
        name: a.displayName ? String(a.displayName) : undefined,
        responseStatus: a.responseStatus ? String(a.responseStatus) : undefined,
        resource: Boolean(a.resource),
      }),
    ),
    roomEmail: payload.roomEmail,
  };
}

/**
 * Reads one event from a calendar; null when Google answers 404. Other failures
 * (including 410 for a deleted event) throw a GoogleApiError.
 */
export async function getEvent(
  eventId: string,
  calendarId: string = "primary",
  accessToken?: string,
): Promise<GoogleEventSummary | null> {
  const token = await getAccessToken(accessToken);
  if (!token) {
    throw new Error(
      "Google Calendar API access token is required to read an event",
    );
  }

  const res = await fetchWithMock(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId,
    )}/events/${encodeURIComponent(eventId)}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok)
    throw await googleApiError("Google Calendar getEvent failed", res);
  return (await res.json()) as GoogleEventSummary;
}

/**
 * Deletes an event from Google Calendar.
 */
export async function deleteEvent(
  eventId: string,
  calendarId: string = "primary",
  accessToken?: string,
): Promise<DeleteEventResult> {
  const token = await getAccessToken(accessToken);

  if (!token) {
    throw new Error(
      "Google Calendar API access token is required to delete an event",
    );
  }

  const res = await fetchWithMock(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId,
    )}/events/${encodeURIComponent(eventId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  // 404/410: the event is already gone, which is what the caller wanted.
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw await googleApiError("Google Calendar deleteEvent failed", res);
  }

  CalendarEventTracker.untrack(eventId);
  return { success: true, id: eventId };
}
