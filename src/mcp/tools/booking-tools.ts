import type { McpServer } from "@modelcontextprotocol/server";
import { BookingQueryService } from "@/services/booking/booking-query-service";
import { BookingService } from "@/services/booking";
import {
  bookMeetingSchema,
  rescheduleMeetingSchema,
  cancelMeetingSchema,
} from "../schemas";
import { resolveProject, verifyScope } from "./auth-helpers";
import type { McpToolContext } from "../types";

function errorResult(err: unknown) {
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

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

// Same rule as the REST routes and Server Actions (organizer or calendar owner).
async function findOwnedBooking(eventId: string, userId: string | undefined) {
  const existing = await BookingQueryService.getBookingById(eventId);
  if (!existing) {
    return { error: errorResult(`Booking '${eventId}' not found`) };
  }
  if (!userId || !BookingService.canModify(existing, userId)) {
    return {
      error: errorResult(
        "Forbidden: Only the meeting organizer or calendar owner may modify this booking",
      ),
    };
  }
  return { existing };
}

// An explicit project that cannot be resolved or that the caller cannot access is an error.
async function linkProject(projectId: string | undefined, userId: string) {
  if (projectId === undefined) return { project: undefined };
  const project = await resolveProject(projectId, userId);
  if (!project) {
    return {
      error: errorResult(
        `Project '${projectId}' not found, or you are not a member of its team`,
      ),
    };
  }
  return { project };
}

export function registerBookingTools(server: McpServer, ctx: McpToolContext) {
  // 1. Tool: book_meeting
  server.registerTool(
    "book_meeting",
    {
      description:
        "Schedule a calendar meeting with an automatic Google Meet video conference. Supports both online-only meetings (no room needed) and in-person meetings with an optional physical room reservation. Suggest title and agenda to the user before booking.",
      inputSchema: bookMeetingSchema,
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({
      summary,
      description,
      start,
      end,
      attendees,
      roomEmail,
      roomId,
      projectId,
    }) => {
      const scopeErr = verifyScope(ctx, "calendar.events");
      if (scopeErr) return scopeErr;

      if (roomEmail || roomId) {
        const roomScopeErr = verifyScope(ctx, "rooms.reservation");
        if (roomScopeErr) return roomScopeErr;
      }

      if (!ctx.userId) {
        return errorResult(
          "Error: book_meeting needs a signed-in Scylla user as the organizer.",
        );
      }

      const token = await ctx.getAccessToken();
      if (!token) {
        return errorResult(
          "Error: No valid Google Calendar authorization available. Please ensure the user is logged in with Google.",
        );
      }

      // Resolve optional linked project and attendee nicknames in parallel
      const [linked, resolvedAttendeeRaw] = await Promise.all([
        linkProject(projectId, ctx.userId),
        Promise.all(
          attendees.map((att) => ctx.resolveAttendeeEmail(att, token)),
        ),
      ]);
      if (linked.error) return linked.error;
      const linkedProject = linked.project;

      // If a project is linked and summary does not already have its tag, prefix cleanly
      let meetingSummary = summary.trim();
      if (
        linkedProject &&
        !meetingSummary.startsWith(`[${linkedProject.name}]`)
      ) {
        meetingSummary = `[${linkedProject.name}] ${meetingSummary}`;
      }

      const resolvedAttendees: string[] = [];
      for (const email of resolvedAttendeeRaw) {
        if (
          email &&
          email.includes("@") &&
          !resolvedAttendees.includes(email)
        ) {
          resolvedAttendees.push(email);
        }
      }

      let created;
      try {
        created = await BookingService.createBooking({
          title: meetingSummary,
          description,
          organizerUserId: ctx.userId,
          roomId: roomId || undefined,
          roomEmail: roomEmail || undefined,
          projectId: linkedProject?.id ?? null,
          startTime: start,
          endTime: end,
          attendees: resolvedAttendees,
        });
      } catch (err) {
        console.error("[MCP book_meeting] Error creating booking:", err, {
          summary: meetingSummary,
          start,
          end,
          roomId,
          roomEmail,
        });
        return errorResult(err);
      }

      return jsonResult({
        message: "Meeting booked successfully on Google Calendar",
        eventId: created.gcalEventId,
        bookingId: created.id,
        summary: created.title,
        start: created.startTime.toISOString(),
        end: created.endTime.toISOString(),
        meetingUrl: created.meetingUrl,
        attendees: created.attendees,
        status: created.status,
        hasRoom: Boolean(created.roomId || roomEmail),
        projectId: created.projectId,
        projectName: linkedProject?.name,
      });
    },
  );

  // 2. Tool: reschedule_meeting
  server.registerTool(
    "reschedule_meeting",
    {
      description:
        "Reschedule an existing meeting to a new time on Google Calendar, updating the Google Meet conference and optional room booking.",
      inputSchema: rescheduleMeetingSchema,
    },
    async ({ eventId, newStart, newEnd, roomEmail, projectId }) => {
      const scopeErr = verifyScope(ctx, "calendar.events");
      if (scopeErr) return scopeErr;

      if (roomEmail) {
        const roomScopeErr = verifyScope(ctx, "rooms.reservation");
        if (roomScopeErr) return roomScopeErr;
      }

      const { existing, error } = await findOwnedBooking(eventId, ctx.userId);
      if (error) return error;

      // findOwnedBooking only succeeds with a caller id.
      const linked = await linkProject(projectId, ctx.userId as string);
      if (linked.error) return linked.error;

      let updated;
      try {
        updated = await BookingService.reschedule(existing.id, {
          startTime: newStart,
          endTime: newEnd,
          roomEmail: roomEmail || undefined,
          projectId: linked.project?.id,
        });
      } catch (err) {
        console.error("[MCP reschedule_meeting] Error:", err);
        return errorResult(err);
      }

      return jsonResult({
        message: "Meeting rescheduled successfully",
        eventId: updated.gcalEventId ?? updated.id,
        bookingId: updated.id,
        start: updated.startTime.toISOString(),
        end: updated.endTime.toISOString(),
        meetingUrl: updated.meetingUrl,
        projectId: updated.projectId,
        projectName: linked.project?.name,
      });
    },
  );

  // 3. Tool: cancel_meeting
  server.registerTool(
    "cancel_meeting",
    {
      description:
        "Cancel an existing meeting, release the physical room, and remove it from Google Calendar.",
      inputSchema: cancelMeetingSchema,
    },
    async ({ eventId }) => {
      const scopeErr = verifyScope(ctx, "calendar.events");
      if (scopeErr) return scopeErr;

      const { existing, error } = await findOwnedBooking(eventId, ctx.userId);
      if (error) return error;

      let cancelled;
      try {
        // Deletes from the organizer's primary calendar with the organizer's token.
        cancelled = await BookingService.cancel(existing.id);
      } catch (err) {
        console.error("[MCP cancel_meeting] Error:", err);
        return errorResult(err);
      }

      return jsonResult({
        message: "Meeting cancelled successfully",
        eventId: cancelled.gcalEventId ?? cancelled.id,
        bookingId: cancelled.id,
        status: cancelled.status,
      });
    },
  );
}
