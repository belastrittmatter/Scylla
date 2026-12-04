import { db } from "@/db";
import { MAX_SLOT_SEARCH_DAYS } from "@/constants/calendar";
import {
  account,
  eventType,
  schedule,
  user,
  booking,
  type Booking,
  type EventType,
} from "@/db/schema";
import { asc, eq, and, gte, lte, inArray, isNull, or, sql } from "drizzle-orm";
import { GoogleCalendarService } from "./google-calendar";
import type { FreeBusyInterval } from "./google-calendar/types";
import { RoomService } from "./rooms";
import { canViewEventTypesOf } from "./booking/event-type-visibility";
import { zonedMidnight } from "@/utils/zoned-midnight";

export interface FindSlotsParams {
  attendees: string[]; // Email addresses or user IDs
  durationMinutes: number;
  startDate: Date | string;
  endDate: Date | string;
  eventTypeId?: string;
  roomId?: string;
  beforeBuffer?: number;
  afterBuffer?: number;
  /** Zone for date-only startDate/endDate; else the caller's saved zone, else Asia/Ho_Chi_Minh. */
  timeZone?: string;
  /** Caller whose saved schedule zone sets the window when no timeZone is passed. */
  callerUserId?: string;
  /** Caller's own Google credentials; without them Google free/busy is skipped. */
  accessToken?: string;
  accountRecord?: typeof account.$inferSelect;
  prefetchedBusy?: Array<{ start: string | number; end: string | number }>;
}

/**
 * SQL predicate: the booking's attendee list contains one of `emails` (case-insensitive).
 */
export function bookingHasAttendee(emails: string[]) {
  const lower = emails.map((e) => e.toLowerCase());
  return sql`exists (select 1 from jsonb_array_elements(${booking.attendees}) a where lower(a->>'email') in (${sql.join(
    lower.map((e) => sql`${e}`),
    sql`, `,
  )}))`;
}

export interface TimeSlot {
  start: string; // ISO 8601
  end: string; // ISO 8601
  available: boolean;
}

export interface WorkingHoursEntry {
  day: number;
  start: string;
  end: string;
}

const DEFAULT_WORKING_HOURS: WorkingHoursEntry[] = [
  { day: 1, start: "08:00", end: "18:00" }, // Mon
  { day: 2, start: "08:00", end: "18:00" }, // Tue
  { day: 3, start: "08:00", end: "18:00" }, // Wed
  { day: 4, start: "08:00", end: "18:00" }, // Thu
  { day: 5, start: "08:00", end: "18:00" }, // Fri
];

function getZonedParts(
  date: Date,
  timeZone?: string,
): { day: number; minutes: number } {
  if (!timeZone) {
    return {
      day: date.getDay(),
      minutes: date.getHours() * 60 + date.getMinutes(),
    };
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });

    const parts = formatter.formatToParts(date);
    let weekdayStr = "";
    let hour = 0;
    let minute = 0;

    for (const p of parts) {
      if (p.type === "weekday") weekdayStr = p.value;
      if (p.type === "hour") hour = parseInt(p.value, 10);
      if (p.type === "minute") minute = parseInt(p.value, 10);
    }

    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };

    const day = weekdayMap[weekdayStr] ?? date.getDay();
    if (hour === 24) hour = 0;
    return { day, minutes: hour * 60 + minute };
  } catch {
    return {
      day: date.getDay(),
      minutes: date.getHours() * 60 + date.getMinutes(),
    };
  }
}

export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight of a YYYY-MM-DD date in `timeZone`; other inputs are taken as instants. */
export function windowBound(value: Date | string, timeZone: string): Date {
  return typeof value === "string" && DATE_ONLY.test(value)
    ? zonedMidnight(value, timeZone)
    : new Date(value);
}

function parseTimeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export interface CreateEventTypeInput {
  userId?: string;
  name: string;
  title?: string;
  slug?: string;
  description?: string;
  duration: number;
  requiresRoom?: boolean;
  beforeBuffer?: number;
  afterBuffer?: number;
}

export class SchedulerService {
  /**
   * The user's own event types ordered by duration. A userId is required so no caller
   * can list every user's event types.
   */
  public static async getEventTypes(userId: string): Promise<EventType[]> {
    return db
      .select()
      .from(eventType)
      .where(eq(eventType.userId, userId))
      .orderBy(asc(eventType.duration), asc(eventType.name));
  }

  /**
   * The user's own event types plus the shared system templates (null userId),
   * ordered by duration then name.
   */
  public static async getEventTypesWithDefaults(
    userId: string,
  ): Promise<EventType[]> {
    return db
      .select()
      .from(eventType)
      .where(or(eq(eventType.userId, userId), isNull(eventType.userId)))
      .orderBy(asc(eventType.duration), asc(eventType.name));
  }

  public static canViewEventTypesOf = canViewEventTypesOf;

  /**
   * Creates a new event type with a sanitized, unique slug.
   */
  public static async createEventType(
    input: CreateEventTypeInput,
  ): Promise<EventType> {
    const baseSlug =
      (input.slug || input.name || "meeting")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "meeting";

    let finalSlug = baseSlug;
    let counter = 1;
    while (true) {
      const existing = await this.getEventTypeBySlug(finalSlug);
      if (!existing) break;
      finalSlug = `${baseSlug}-${counter++}`;
    }

    const [created] = await db
      .insert(eventType)
      .values({
        userId: input.userId,
        name: input.name,
        title: input.title || input.name,
        slug: finalSlug,
        description: input.description,
        duration: input.duration || 30,
        requiresRoom: input.requiresRoom ?? false,
        beforeBuffer: input.beforeBuffer ?? 0,
        afterBuffer: input.afterBuffer ?? 0,
      })
      .returning();

    return created;
  }

  /**
   * Lookup event type by slug.
   */
  public static async getEventTypeBySlug(
    slug: string,
  ): Promise<EventType | null> {
    const results = await db
      .select()
      .from(eventType)
      .where(eq(eventType.slug, slug))
      .limit(1);
    return results[0] || null;
  }

  /**
   * Lookup event type by ID.
   */
  public static async getEventTypeById(id: string): Promise<EventType | null> {
    const results = await db
      .select()
      .from(eventType)
      .where(eq(eventType.id, id))
      .limit(1);
    return results[0] || null;
  }

  /**
   * Calculates open time slots across attendees by:
   * 1. Intersecting user working hours from the `schedule` table.
   * 2. Querying Google Calendar Free/Busy intervals and DB confirmed bookings.
   * 3. Subtracting busy intervals and applying before/after buffer padding.
   */
  public static async findSlots(params: FindSlotsParams): Promise<TimeSlot[]> {
    let durationMinutes = params.durationMinutes;
    let beforeBuffer = params.beforeBuffer ?? 0;
    let afterBuffer = params.afterBuffer ?? 0;

    // If eventTypeId is provided, resolve default duration and buffers if not explicitly given
    if (params.eventTypeId) {
      const et = await this.getEventTypeById(params.eventTypeId);
      if (et) {
        if (!durationMinutes) durationMinutes = et.duration;
        if (params.beforeBuffer === undefined) beforeBuffer = et.beforeBuffer;
        if (params.afterBuffer === undefined) afterBuffer = et.afterBuffer;
      }
    }

    if (!durationMinutes || durationMinutes <= 0) {
      durationMinutes = 30;
    }

    const windowZone = await this.resolveWindowZone(
      params.timeZone,
      params.callerUserId,
    );
    const startWindow = windowBound(params.startDate, windowZone);
    const endWindow = windowBound(params.endDate, windowZone);

    // Also rejects invalid dates (NaN compares false).
    if (!(startWindow < endWindow)) {
      return [];
    }
    // Iteration budget for every caller: at most MAX_SLOT_SEARCH_DAYS * 96 steps.
    const maxEndMs = startWindow.getTime() + MAX_SLOT_SEARCH_DAYS * 86_400_000;
    if (endWindow.getTime() > maxEndMs) endWindow.setTime(maxEndMs);

    // Resolve attendee emails and schedules in parallel
    const resolvedAttendeeInfo = await Promise.all(
      params.attendees.map(async (att) => {
        let resolvedEmail = att;
        let dbUser = null;

        if (att.includes("@")) {
          resolvedEmail = att.trim().toLowerCase();
          const users = await db
            .select()
            .from(user)
            .where(eq(user.email, resolvedEmail))
            .limit(1);
          dbUser = users[0] || null;
        } else {
          const users = await db
            .select()
            .from(user)
            .where(eq(user.id, att))
            .limit(1);
          if (users[0]) {
            dbUser = users[0];
            resolvedEmail = users[0].email;
          }
        }

        if (dbUser) {
          const scheds = await db
            .select()
            .from(schedule)
            .where(eq(schedule.userId, dbUser.id))
            .limit(1);

          if (scheds[0]) {
            return {
              email: resolvedEmail,
              userId: dbUser.id,
              schedule: {
                email: resolvedEmail,
                // Working hours are in the attendee's own zone, never the caller's.
                timeZone: scheds[0].timeZone || "Asia/Ho_Chi_Minh",
                workingHours: scheds[0].workingHours || DEFAULT_WORKING_HOURS,
              },
            };
          }
        }

        return {
          email: resolvedEmail,
          userId: dbUser?.id || null,
          schedule: {
            email: resolvedEmail,
            timeZone: "Asia/Ho_Chi_Minh",
            workingHours: DEFAULT_WORKING_HOURS,
          },
        };
      }),
    );

    const attendeeEmails = resolvedAttendeeInfo.map((info) => info.email);
    const attendeeSchedules = resolvedAttendeeInfo.map((info) => info.schedule);
    const attendeeUserIds = resolvedAttendeeInfo
      .map((info) => info.userId)
      .filter((id): id is string => Boolean(id));

    // Build consolidated busy intervals: [startMs, endMs]
    const busyIntervals: Array<{ start: number; end: number }> = [];

    if (params.prefetchedBusy) {
      for (const inv of params.prefetchedBusy) {
        const bStart =
          typeof inv.start === "number"
            ? inv.start
            : new Date(inv.start).getTime();
        const bEnd =
          typeof inv.end === "number" ? inv.end : new Date(inv.end).getTime();
        if (bEnd > bStart) {
          busyIntervals.push({ start: bStart, end: bEnd });
        }
      }
    } else {
      const room = params.roomId
        ? await RoomService.getRoomById(params.roomId)
        : null;
      // A room can be busy under either of its addresses.
      const calendarQueryEmails = Array.from(
        new Set(
          [...attendeeEmails, room?.email, room?.googleResourceEmail].filter(
            (e): e is string => Boolean(e),
          ),
        ),
      );

      const { freeBusy: gcalFreeBusy, bookings: existingBookings } =
        await this.loadBusy({
          start: startWindow,
          end: endWindow,
          emails: attendeeEmails,
          userIds: attendeeUserIds,
          roomIds: params.roomId ? [params.roomId] : [],
          calendarEmails: calendarQueryEmails,
          // Without the caller's own credentials, loadBusy skips Google rather than use server credentials.
          credentials: {
            accessToken: params.accessToken,
            accountRecord: params.accountRecord,
          },
        });

      for (const email of calendarQueryEmails) {
        const intervals = gcalFreeBusy[email] || [];
        for (const inv of intervals) {
          const bStart = new Date(inv.start).getTime();
          const bEnd = new Date(inv.end).getTime();
          if (bEnd > bStart) {
            busyIntervals.push({ start: bStart, end: bEnd });
          }
        }
      }

      for (const b of existingBookings) {
        const bStart = b.startTime.getTime();
        const bEnd = b.endTime.getTime();
        if (bEnd > bStart) {
          busyIntervals.push({ start: bStart, end: bEnd });
        }
      }
    }

    // Step configuration (15m increments so slots starting at :15 / :45 after meetings are captured)
    const stepMinutes = 15;
    const stepMs = stepMinutes * 60 * 1000;
    const durationMs = durationMinutes * 60 * 1000;
    const beforeBufferMs = beforeBuffer * 60 * 1000;
    const afterBufferMs = afterBuffer * 60 * 1000;

    const availableSlots: TimeSlot[] = [];

    // Align start to the nearest step increment
    let currentMs = Math.ceil(startWindow.getTime() / stepMs) * stepMs;
    const endWindowMs = endWindow.getTime();

    while (currentMs + durationMs <= endWindowMs) {
      const slotStart = new Date(currentMs);
      const slotEnd = new Date(currentMs + durationMs);

      // 1. Check working hours for all attendees
      let withinWorkingHours = true;

      for (const sched of attendeeSchedules) {
        const startZoned = getZonedParts(slotStart, sched.timeZone);
        const endZoned = getZonedParts(slotEnd, sched.timeZone);

        // Find working hours entry for this day
        const dayWorkingHours = sched.workingHours.find(
          (wh) => wh.day === startZoned.day,
        );

        if (!dayWorkingHours) {
          withinWorkingHours = false;
          break;
        }

        const openMinutes = parseTimeToMinutes(dayWorkingHours.start);
        const closeMinutes = parseTimeToMinutes(dayWorkingHours.end);

        // Slot must begin and end within working hours on that day
        if (
          startZoned.minutes < openMinutes ||
          endZoned.minutes > closeMinutes ||
          startZoned.day !== endZoned.day
        ) {
          withinWorkingHours = false;
          break;
        }
      }

      if (withinWorkingHours) {
        // 2. Check collision with busy intervals (including before/after buffer padding)
        const paddedStartMs = currentMs - beforeBufferMs;
        const paddedEndMs = currentMs + durationMs + afterBufferMs;

        const hasCollision = busyIntervals.some(
          (inv) => paddedStartMs < inv.end && paddedEndMs > inv.start,
        );

        if (!hasCollision) {
          availableSlots.push({
            start: slotStart.toISOString(),
            end: slotEnd.toISOString(),
            available: true,
          });
        }
      }

      currentMs += stepMs;
    }

    return availableSlots;
  }

  /**
   * Zone for the search window: the explicit `timeZone`, else the caller's saved
   * schedule zone, else Asia/Ho_Chi_Minh.
   */
  public static async resolveWindowZone(
    timeZone?: string,
    callerUserId?: string,
  ): Promise<string> {
    if (timeZone) return timeZone;
    return callerUserId
      ? (await this.getUserSchedule(callerUserId)).timeZone
      : "Asia/Ho_Chi_Minh";
  }

  /**
   * Confirmed bookings touching these people or rooms, and Google free/busy for
   * `calendarEmails` (skipped without `credentials`), overlapping [start, end].
   * Throws on a DB failure so callers never read it as free time.
   */
  public static async loadBusy(params: {
    start: Date;
    end: Date;
    emails: string[];
    userIds: string[];
    roomIds: string[];
    calendarEmails: string[];
    credentials?: {
      accessToken?: string;
      accountRecord?: typeof account.$inferSelect;
    };
  }): Promise<{
    bookings: Booking[];
    freeBusy: Record<string, FreeBusyInterval[]>;
  }> {
    // Only bookings touching these attendees or rooms; never other tenants' calendars.
    const bookingScope = or(
      params.userIds.length > 0
        ? inArray(booking.organizerUserId, params.userIds)
        : undefined,
      params.roomIds.length > 0
        ? inArray(booking.roomId, params.roomIds)
        : undefined,
      params.emails.length > 0 ? bookingHasAttendee(params.emails) : undefined,
    );
    const [freeBusy, bookings] = await Promise.all([
      Boolean(
        params.credentials?.accessToken || params.credentials?.accountRecord,
      ) && params.calendarEmails.length > 0
        ? GoogleCalendarService.getFreeBusy(
            params.calendarEmails,
            params.start,
            params.end,
            params.credentials,
          )
        : Promise.resolve({}),
      bookingScope
        ? db
            .select()
            .from(booking)
            .where(
              and(
                eq(booking.status, "confirmed"),
                gte(booking.endTime, params.start),
                lte(booking.startTime, params.end),
                bookingScope,
              ),
            )
        : Promise.resolve([]),
    ]);
    return { bookings, freeBusy };
  }

  /**
   * Retrieves the configured working hours schedule for a user by id or email.
   * Defaults to Monday-Friday 08:00 - 18:00 if no custom schedule exists.
   */
  public static async getUserSchedule(userIdOrEmail?: string): Promise<{
    workingHours: WorkingHoursEntry[];
    timeZone: string;
  }> {
    if (!userIdOrEmail) {
      return {
        workingHours: DEFAULT_WORKING_HOURS,
        timeZone: "Asia/Ho_Chi_Minh",
      };
    }

    let targetUserId = userIdOrEmail;
    if (userIdOrEmail.includes("@")) {
      const users = await db
        .select()
        .from(user)
        .where(eq(user.email, userIdOrEmail.trim().toLowerCase()))
        .limit(1);
      if (users[0]) {
        targetUserId = users[0].id;
      }
    }

    const scheds = await db
      .select()
      .from(schedule)
      .where(eq(schedule.userId, targetUserId))
      .limit(1);

    if (scheds[0]) {
      return {
        workingHours: scheds[0].workingHours || DEFAULT_WORKING_HOURS,
        timeZone: scheds[0].timeZone || "Asia/Ho_Chi_Minh",
      };
    }

    return {
      workingHours: DEFAULT_WORKING_HOURS,
      timeZone: "Asia/Ho_Chi_Minh",
    };
  }
}
