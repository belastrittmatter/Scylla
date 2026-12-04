// Raw path for reschedule_meeting / cancel_meeting on Google events that have no
// Scylla booking row: caller's own primary calendar and token, organizer only.
import {
  GoogleApiError,
  GoogleCalendarService,
} from "@/services/google-calendar";
import type { McpToolContext } from "../types";

export const UNMANAGED_NOTE =
  "Changed a Google Calendar event that Scylla does not manage; no Scylla booking was updated.";

export function errorResult(err: unknown) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: err instanceof Error ? err.message : String(err),
      },
    ],
  };
}

export function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

export type Op = "book" | "reschedule" | "cancel";
const CHECK_ID = "Check the event id with get_my_agenda.";

// What was attempted, why it was refused, and what to do next.
function refuse(op: Op, eventId: string, why: string, next: string) {
  return errorResult(
    `Could not ${op} event ${eventId}: ${why} (this event is not managed by Scylla). ${next}`,
  );
}

function nextStepForGoogle(op: Op, status: number, reason: string) {
  if (status === 401) return "Reconnect Google Calendar, then retry.";
  if (status === 429 || status >= 500 || /rateLimit/i.test(reason)) {
    return "Retry later.";
  }
  if (op !== "book" && (status === 404 || status === 410)) return CHECK_ID;
  if (op !== "book" && status === 403) {
    return `Check in Google Calendar that you can edit this event, or ask the organizer to ${op} it; if it keeps failing, reconnect Google Calendar.`;
  }
  return "Retry later, or reconnect Google Calendar if it keeps failing.";
}

// Only status and Google's short reason reach the client; callers log the raw body server-side.
export function describeGoogleError(op: Op, err: GoogleApiError) {
  const reason = /^[A-Za-z_]{1,64}$/.test(err.reason ?? "")
    ? (err.reason as string)
    : "unknown";
  return {
    why: `Google Calendar returned HTTP ${err.status} (${reason})`,
    next: nextStepForGoogle(op, err.status, reason),
  };
}

function googleFailure(op: Op, eventId: string, err: unknown) {
  console.error(`[MCP ${op}_meeting] Unmanaged event ${eventId} failed:`, err);
  if (err instanceof GoogleApiError) {
    const { why, next } = describeGoogleError(op, err);
    return refuse(op, eventId, why, next);
  }
  return refuse(
    op,
    eventId,
    "the Google Calendar request failed",
    "Retry later, or reconnect Google Calendar if it keeps failing.",
  );
}

// Returns the caller's token when the event is on their primary calendar and they organize it.
async function loadOwnEvent(ctx: McpToolContext, op: Op, eventId: string) {
  // Never fall back to server credentials: the caller's own token or nothing.
  const token = await ctx.getAccessToken();
  if (!token) {
    return {
      error: refuse(
        op,
        eventId,
        "no Google Calendar authorization is available for your account",
        "Reconnect Google Calendar, then retry.",
      ),
    };
  }
  let event;
  try {
    event = await GoogleCalendarService.getEvent(eventId, "primary", token);
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 410) {
      return {
        error: refuse(
          op,
          eventId,
          "the event was not found; it has been deleted",
          CHECK_ID,
        ),
      };
    }
    return { error: googleFailure(op, eventId, err) };
  }
  if (!event) {
    return {
      error: refuse(
        op,
        eventId,
        "the event is not on your primary Google Calendar and no Scylla booking has this id",
        CHECK_ID,
      ),
    };
  }
  if (event.status === "cancelled") {
    return {
      error: refuse(
        op,
        eventId,
        "the event was not found; it is already cancelled",
        CHECK_ID,
      ),
    };
  }
  if (event.organizer?.self !== true) {
    return {
      error: refuse(
        op,
        eventId,
        "you are not its organizer",
        `Ask the organizer to ${op} it, or decline it in Google Calendar.`,
      ),
    };
  }
  return { token };
}

export async function rescheduleUnmanagedEvent(
  ctx: McpToolContext,
  args: {
    eventId: string;
    newStart: string;
    newEnd: string;
    roomEmail?: string;
    projectId?: string;
  },
) {
  const { eventId } = args;
  if (args.projectId !== undefined) {
    return refuse(
      "reschedule",
      eventId,
      "projectId can only be set on meetings booked through Scylla",
      "Retry without projectId.",
    );
  }
  const start = new Date(args.newStart);
  const end = new Date(args.newEnd);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return refuse(
      "reschedule",
      eventId,
      `newStart '${args.newStart}' or newEnd '${args.newEnd}' is not a valid date`,
      "Send ISO 8601 times.",
    );
  }
  if (start >= end) {
    return refuse(
      "reschedule",
      eventId,
      `the new start ${start.toISOString()} is not before the new end ${end.toISOString()}`,
      "Send a newStart earlier than newEnd.",
    );
  }

  const own = await loadOwnEvent(ctx, "reschedule", eventId);
  if (own.error) return own.error;
  try {
    // No attendees: updateEvent keeps the event's guests (and swaps only the room).
    const updated = await GoogleCalendarService.updateEvent(
      eventId,
      { start, end, roomEmail: args.roomEmail },
      own.token,
    );
    return jsonResult({
      message: UNMANAGED_NOTE,
      eventId: updated.id,
      start: updated.start.dateTime,
      end: updated.end.dateTime,
      meetingUrl: updated.meetingUrl,
    });
  } catch (err) {
    return googleFailure("reschedule", eventId, err);
  }
}

export async function cancelUnmanagedEvent(
  ctx: McpToolContext,
  eventId: string,
) {
  const own = await loadOwnEvent(ctx, "cancel", eventId);
  if (own.error) return own.error;
  try {
    // deleteEvent treats 404/410 as already deleted.
    await GoogleCalendarService.deleteEvent(eventId, "primary", own.token);
    return jsonResult({ message: UNMANAGED_NOTE, eventId });
  } catch (err) {
    return googleFailure("cancel", eventId, err);
  }
}
