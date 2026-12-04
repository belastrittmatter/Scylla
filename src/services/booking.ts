import { db } from "@/db";
import { booking, type Booking } from "@/db/schema";
import { eq } from "drizzle-orm";
import { GoogleCalendarService } from "./google-calendar";
import { RoomService } from "./rooms";
import { ProjectService } from "./project/project-service";
import { TeamService } from "./team/team-service";
import {
  getOrganizerToken,
  normalizeAttendees,
  sanitizeBookingDescription,
} from "./booking/booking-token-helper";
import {
  BookingQueryService,
  type BookingAttendee,
} from "./booking/booking-query-service";
import {
  BookingSeriesService,
  type CancelBookingSeriesOptions,
  type CancelSeriesOptions,
} from "./booking/booking-series-service";

export type { BookingAttendee };

export interface CreateBookingPayload {
  title: string;
  description?: string;
  seriesId?: string;
  /** @deprecated Ignored: descriptions are always stripped of series markers. */
  sanitizeDescription?: boolean;
  eventTypeId?: string;
  organizerUserId: string;
  roomId?: string;
  /** Used when `roomId` is absent or not in the catalog; uncatalogued emails go to Google as-is. */
  roomEmail?: string;
  projectId?: string | null;
  startTime: Date | string;
  endTime: Date | string;
  attendees?: Array<string | BookingAttendee>;
}

export interface ReschedulePayload {
  startTime?: Date | string;
  endTime?: Date | string;
  roomId?: string;
  roomEmail?: string;
  projectId?: string | null;
  title?: string;
  description?: string;
}

const GOOGLE_RESOURCE_ROOM_EMAIL_RE =
  /^[^\s@]+@resource\.calendar\.google\.com$/i;

function isGoogleResourceRoomEmail(email: string): boolean {
  return GOOGLE_RESOURCE_ROOM_EMAIL_RE.test(email.trim());
}

/**
 * Resolves a requested room by id, then by email (`email` or `googleResourceEmail`).
 * Rejects unknown ids (unless `roomId === roomEmail` for a Google-only room),
 * inactive rooms, and non-resource uncatalogued emails.
 */
async function findRequestedRoom(roomId?: string, roomEmail?: string) {
  const trimmedId = roomId?.trim() || undefined;
  const trimmedEmail = roomEmail?.trim() || undefined;

  let room = trimmedId ? await RoomService.getRoomById(trimmedId) : null;
  if (trimmedId && !room) {
    const sameAsEmail =
      Boolean(trimmedEmail) &&
      trimmedId.toLowerCase() === trimmedEmail!.toLowerCase();
    if (!sameAsEmail) {
      throw new Error(`Room with ID ${trimmedId} not found`);
    }
  }
  if (!room && trimmedEmail) {
    room = await RoomService.getRoomByEmail(trimmedEmail);
  }
  if (room && !room.isActive) {
    throw new Error(`Room "${room.name}" is currently inactive`);
  }
  if (!room && trimmedEmail && !isGoogleResourceRoomEmail(trimmedEmail)) {
    throw new Error(
      `Room "${trimmedEmail}" not found in catalog and is not a Google Calendar resource room (@resource.calendar.google.com)`,
    );
  }
  return room;
}

// Legacy MCP rows carry only `googleEventId`. Without the organizer's own token,
// GoogleCalendarService would fall back to server credentials, so refuse instead
// (mock mode never reaches Google, so tests keep their token-less organizers).
async function requireOrganizerToken(
  existing: Pick<Booking, "gcalEventId" | "googleEventId" | "organizerUserId">,
) {
  const googleEventId = existing.gcalEventId ?? existing.googleEventId;
  const organizerToken = await getOrganizerToken(existing.organizerUserId);
  if (googleEventId && !organizerToken && !GoogleCalendarService.isMockMode()) {
    throw new Error(
      "The organizer's Google Calendar is not connected: reconnect Google Calendar, then retry.",
    );
  }
  return { googleEventId, organizerToken };
}

export class BookingService {
  /** The organizer's Google token; kept on the class for existing callers. */
  public static getOrganizerToken = getOrganizerToken;

  /**
   * Creates a new booking atomically:
   * 1. Creates a Google Calendar event with a Google Meet conference link.
   * 2. Inserts the booking record into PostgreSQL.
   * 3. Rolls back Google Calendar event if the database transaction fails.
   */
  public static async createBooking(
    payload: CreateBookingPayload,
    // Pass a transaction to make the insert part of the caller's conflict check.
    executor: Pick<typeof db, "insert"> = db,
  ): Promise<Booking> {
    const start = new Date(payload.startTime);
    const end = new Date(payload.endTime);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new Error("Invalid start or end time");
    }
    if (start >= end) {
      throw new Error("startTime must be before endTime");
    }
    if (
      !(await this.canLinkProject(
        { projectId: null },
        payload.projectId,
        payload.organizerUserId,
      ))
    ) {
      throw new Error(
        "Forbidden: Organizer is not a member of the project team",
      );
    }

    const normalized = normalizeAttendees(payload.attendees);

    const [room, organizerToken] = await Promise.all([
      findRequestedRoom(payload.roomId, payload.roomEmail),
      getOrganizerToken(payload.organizerUserId),
    ]);

    if (room && room.capacity && normalized.length > room.capacity) {
      throw new Error(
        `Room "${room.name}" capacity of ${room.capacity} exceeded by attendee count (${normalized.length})`,
      );
    }

    const roomEmail = room
      ? room.googleResourceEmail || room.email
      : payload.roomEmail?.trim() || undefined;

    const cleanDesc = sanitizeBookingDescription(payload.description);
    let finalDescription = cleanDesc;
    if (payload.seriesId) {
      finalDescription = cleanDesc
        ? `${cleanDesc}\n\n<!--series:${payload.seriesId}-->`
        : `<!--series:${payload.seriesId}-->`;
    }

    const gcalEvent = await GoogleCalendarService.createEvent(
      {
        title: payload.title,
        description: finalDescription,
        start,
        end,
        attendees: normalized.map((a) => ({
          email: a.email,
          name: a.name,
        })),
        roomEmail,
        conference: true,
      },
      organizerToken,
    );

    try {
      const [newBooking] = await executor
        .insert(booking)
        .values({
          title: payload.title,
          description: finalDescription,
          eventTypeId: payload.eventTypeId,
          organizerUserId: payload.organizerUserId,
          roomId: room?.id,
          projectId: payload.projectId || null,
          startTime: start,
          endTime: end,
          status: "confirmed",
          attendees: normalized,
          gcalEventId: gcalEvent.id,
          meetingUrl: gcalEvent.meetingUrl || gcalEvent.hangoutsLink,
        })
        .returning();

      return newBooking;
    } catch (err) {
      if (gcalEvent.id) {
        await GoogleCalendarService.deleteEvent(
          gcalEvent.id,
          "primary",
          organizerToken,
        ).catch((rollbackErr) => {
          console.error(
            `[BookingService] Failed to roll back Google Calendar event ${gcalEvent.id}:`,
            rollbackErr,
          );
        });
      }
      throw err;
    }
  }

  public static async reschedule(
    id: string,
    payload: ReschedulePayload,
  ): Promise<Booking> {
    const existing = await this.getBookingById(id);
    if (!existing) {
      throw new Error(`Booking with ID ${id} not found`);
    }

    if (existing.status === "cancelled") {
      throw new Error("Cannot reschedule a cancelled booking");
    }

    const start = payload.startTime
      ? new Date(payload.startTime)
      : existing.startTime;
    const end = payload.endTime ? new Date(payload.endTime) : existing.endTime;

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new Error("Invalid start or end time");
    }
    if (start >= end) {
      throw new Error("startTime must be before endTime");
    }

    const roomRequested = Boolean(
      payload.roomId?.trim() || payload.roomEmail?.trim(),
    );
    let targetRoomId =
      payload.roomId !== undefined ? payload.roomId || null : existing.roomId;
    let roomEmail: string | undefined;
    if (roomRequested) {
      const room = await findRequestedRoom(payload.roomId, payload.roomEmail);
      targetRoomId = room?.id ?? null;
      roomEmail = room
        ? room.googleResourceEmail || room.email
        : payload.roomEmail?.trim() || undefined;
    } else if (targetRoomId) {
      const room = await RoomService.getRoomById(targetRoomId);
      if (room) {
        roomEmail = room.googleResourceEmail || room.email;
      }
    }

    const targetTitle =
      payload.title !== undefined ? payload.title : existing.title;

    const cleanDesc =
      payload.description !== undefined
        ? sanitizeBookingDescription(payload.description)
        : undefined;
    const existingSeriesMatch = existing.description?.match(
      /<!--series:[a-zA-Z0-9_-]+-->/,
    );
    const targetDescription =
      payload.description !== undefined
        ? existingSeriesMatch
          ? cleanDesc
            ? `${cleanDesc}\n\n${existingSeriesMatch[0]}`
            : existingSeriesMatch[0]
          : cleanDesc || null
        : existing.description;

    const { googleEventId, organizerToken } =
      await requireOrganizerToken(existing);

    // When no catalog room is linked and no room change is requested, omit attendees
    // so Google's existing attendees (including any uncatalogued resource room) stay intact.
    const preserveGoogleAttendees =
      !roomRequested &&
      payload.roomId === undefined &&
      existing.roomId === null;

    if (googleEventId) {
      await GoogleCalendarService.updateEvent(
        googleEventId,
        {
          start,
          end,
          roomEmail,
          title: targetTitle,
          // "" clears the Google description; undefined would leave it untouched.
          description:
            targetDescription ??
            (payload.description !== undefined ? "" : undefined),
          attendees: preserveGoogleAttendees ? undefined : existing.attendees,
        },
        organizerToken,
      );
    }

    const [updated] = await db
      .update(booking)
      .set({
        startTime: start,
        endTime: end,
        roomId: targetRoomId,
        // Write the link only when asked, so a concurrent change is not overwritten.
        ...(payload.projectId !== undefined && {
          projectId: payload.projectId,
        }),
        title: targetTitle,
        description: targetDescription,
        updatedAt: new Date(),
      })
      .where(eq(booking.id, existing.id))
      .returning();

    return updated;
  }

  public static async cancel(id: string, reason?: string): Promise<Booking> {
    const existing = await this.getBookingById(id);
    if (!existing) {
      throw new Error(`Booking with ID ${id} not found`);
    }

    const { googleEventId, organizerToken } =
      await requireOrganizerToken(existing);

    // Throws on Google failures (404/410 count as deleted) so the row stays active.
    if (googleEventId) {
      await GoogleCalendarService.deleteEvent(
        googleEventId,
        "primary",
        organizerToken,
      );
    }

    const [cancelled] = await db
      .update(booking)
      .set({
        status: "cancelled",
        cancellationReason: reason || null,
        updatedAt: new Date(),
      })
      .where(eq(booking.id, existing.id))
      .returning();

    return cancelled;
  }

  public static async cancelSeries(
    options: CancelSeriesOptions,
  ): Promise<Booking[]> {
    return BookingSeriesService.cancelSeries(options);
  }

  public static async cancelSeriesByBooking(
    options: CancelSeriesOptions | CancelBookingSeriesOptions,
  ): Promise<Booking[]> {
    return BookingSeriesService.cancelSeriesByBooking(options, (bookingId, r) =>
      this.cancel(bookingId, r),
    );
  }

  public static async getBookingById(id: string): Promise<Booking | null> {
    return BookingQueryService.getBookingById(id);
  }

  public static async getAgenda(
    userId: string,
    date: Date | string,
  ): Promise<Booking[]> {
    return BookingQueryService.getAgenda(userId, date);
  }

  /**
   * Who may reschedule or cancel a booking: its organizer or calendar owner.
   * Attendees can see a booking on their agenda but never change it.
   * Shared by Server Actions and the REST route so both enforce one rule.
   */
  public static canModify(
    b: Pick<Booking, "organizerUserId" | "userId">,
    userId: string,
  ): boolean {
    return b.organizerUserId === userId || b.userId === userId;
  }

  /**
   * A booking may only be linked to a project whose team `userId` belongs to.
   * Clearing the link or keeping the current one needs no check.
   */
  public static async canLinkProject(
    b: Pick<Booking, "projectId">,
    projectId: string | null | undefined,
    userId: string,
  ): Promise<boolean> {
    if (!projectId || projectId === b.projectId) return true;
    const proj = await ProjectService.getProjectById(projectId);
    return proj ? TeamService.isTeamMember(proj.teamId, userId) : false;
  }
}
