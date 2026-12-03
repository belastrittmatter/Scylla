import { afterEach, describe, expect, test } from "bun:test";
import { db } from "@/db";
import { user, meetingRoom, eventType, booking } from "@/db/schema";
import { eq } from "drizzle-orm";
import { BookingService } from "@/services/booking";
import { GoogleCalendarService } from "@/services/google-calendar";
import { SchedulerService } from "@/services/scheduler";
import { DELETE as cancelBookingHandler } from "@/app/api/bookings/[id]/route";

const originalFetch = globalThis.fetch;

async function insertUser(label: string) {
  const [u] = await db
    .insert(user)
    .values({
      id: crypto.randomUUID(),
      name: label,
      email: `${label.toLowerCase().replace(/\s+/g, "-")}-${crypto.randomUUID()}@example.com`,
    })
    .returning();
  return u;
}

describe("Issue #98 GCal Lifecycle & Correctness", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    GoogleCalendarService.clearCache();
  });

  test("BookingService.cancel persists cancellationReason in database", async () => {
    const organizer = await insertUser("Lifecycle Organizer");
    try {
      const created = await BookingService.createBooking({
        title: "Team Sync",
        organizerUserId: organizer.id,
        startTime: new Date(Date.now() + 3600000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
      });

      const cancelled = await BookingService.cancel(
        created.id,
        "Emergency conflict with VIP client",
      );

      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.cancellationReason).toBe(
        "Emergency conflict with VIP client",
      );
    } finally {
      await db.delete(booking).where(eq(booking.organizerUserId, organizer.id));
      await db.delete(user).where(eq(user.id, organizer.id));
    }
  });

  test("DELETE /api/bookings/[id] stores the cancellation reason and rejects an invalid one", async () => {
    const organizer = await insertUser("Reason Organizer");
    try {
      const created = await BookingService.createBooking({
        title: "Reason Sync",
        organizerUserId: organizer.id,
        startTime: new Date(Date.now() + 3600000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
      });
      const del = (body: unknown) =>
        cancelBookingHandler(
          new Request(`http://localhost:3000/api/bookings/${created.id}`, {
            method: "DELETE",
            headers: {
              "x-user-id": organizer.id,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          }),
          { params: Promise.resolve({ id: created.id }) },
        );

      expect((await del({ reason: "x".repeat(501) })).status).toBe(400);

      const res = await del({ reason: "  Client rescheduled  " });
      expect(res.status).toBe(200);
      const [stored] = await db
        .select()
        .from(booking)
        .where(eq(booking.id, created.id));
      expect(stored.status).toBe("cancelled");
      expect(stored.cancellationReason).toBe("Client rescheduled");
    } finally {
      await db.delete(booking).where(eq(booking.organizerUserId, organizer.id));
      await db.delete(user).where(eq(user.id, organizer.id));
    }
  });

  test.each([429, 403, 500])(
    "GoogleCalendarService.updateEvent throws on HTTP %d instead of faking success",
    async (status) => {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
          status,
          headers: { "Content-Type": "application/json" },
        })) as unknown as typeof globalThis.fetch;

      await expect(
        GoogleCalendarService.updateEvent("evt-123", {
          title: "Failed update",
          accessToken: "valid-token",
        }),
      ).rejects.toThrow("Google Calendar updateEvent failed");
    },
  );

  test("GoogleCalendarService.updateEvent with roomEmail and no attendees swaps the room and keeps guests", async () => {
    let patchBody: { attendees?: unknown } | undefined;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (init?.method === "PATCH") {
        patchBody = JSON.parse(String(init.body));
        return Response.json({ id: "evt-room", ...patchBody });
      }
      return Response.json({
        id: "evt-room",
        attendees: [
          { email: "guest@example.com", displayName: "Guest" },
          { email: "old-room@resource.calendar.google.com", resource: true },
        ],
      });
    }) as unknown as typeof globalThis.fetch;

    await GoogleCalendarService.updateEvent("evt-room", {
      roomEmail: "new-room@resource.calendar.google.com",
      accessToken: "valid-token",
    });

    expect(patchBody?.attendees).toEqual([
      { email: "guest@example.com", displayName: "Guest" },
      { email: "new-room@resource.calendar.google.com", resource: true },
    ]);
  });

  test("GoogleCalendarService.listEvents keeps Google's exclusive end date for all-day events", async () => {
    globalThis.fetch = (async () =>
      Response.json({
        items: [
          {
            id: "allday-event-1",
            summary: "Full Day Offsite",
            start: { date: "2026-11-10" },
            end: { date: "2026-11-11" },
          },
        ],
      })) as unknown as typeof globalThis.fetch;

    const events = await GoogleCalendarService.listEvents("primary", {
      accessToken: "dummy-token",
    });

    expect(events.length).toBe(1);
    expect(events[0].isAllDay).toBe(true);
    expect(events[0].start.dateTime).toBe("2026-11-10T00:00:00.000Z");
    expect(events[0].end.dateTime).toBe("2026-11-11T00:00:00.000Z");
  });

  test("BookingService rejects an inactive room", async () => {
    const organizer = await insertUser("Capacity Organizer");
    const [testRoom] = await db
      .insert(meetingRoom)
      .values({
        name: "Inactive Phone Booth",
        email: `inactive-booth-${crypto.randomUUID()}@resource.calendar.google.com`,
        capacity: 1,
        isActive: false,
      })
      .returning();

    try {
      await expect(
        BookingService.createBooking({
          title: "Test Inactive Room",
          organizerUserId: organizer.id,
          startTime: new Date(Date.now() + 3600000).toISOString(),
          endTime: new Date(Date.now() + 7200000).toISOString(),
          roomId: testRoom.id,
        }),
      ).rejects.toThrow("inactive");
    } finally {
      await db.delete(meetingRoom).where(eq(meetingRoom.id, testRoom.id));
      await db.delete(user).where(eq(user.id, organizer.id));
    }
  });

  describe("listResourceRooms", () => {
    const roomItem = (n: number) => ({
      resourceEmail: `room-${n}@resource.calendar.google.com`,
      resourceName: `Room ${n}`,
      capacity: 4,
    });

    test("follows nextPageToken across pages", async () => {
      const pageTokens: Array<string | null> = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const pageToken = new URL(String(input)).searchParams.get("pageToken");
        pageTokens.push(pageToken);
        return Response.json(
          pageToken
            ? { items: [roomItem(2)] }
            : { items: [roomItem(1)], nextPageToken: "page-2" },
        );
      }) as unknown as typeof globalThis.fetch;

      const rooms = await GoogleCalendarService.listResourceRooms("token-a");

      expect(pageTokens).toEqual([null, "page-2"]);
      expect(rooms.map((r) => r.email)).toEqual([
        "room-1@resource.calendar.google.com",
        "room-2@resource.calendar.google.com",
      ]);
    });

    test("caches rooms per account, not process-wide", async () => {
      globalThis.fetch = (async (
        _input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        const auth = new Headers(init?.headers).get("Authorization");
        return Response.json({
          items: [roomItem(auth === "Bearer token-a" ? 1 : 2)],
        });
      }) as unknown as typeof globalThis.fetch;

      const a = await GoogleCalendarService.listResourceRooms("token-a");
      const b = await GoogleCalendarService.listResourceRooms("token-b");

      expect(a[0].email).toBe("room-1@resource.calendar.google.com");
      expect(b[0].email).toBe("room-2@resource.calendar.google.com");
    });
  });

  test("createEventType falls back to a 'meeting' slug base when the name has no slug characters", async () => {
    const owner = await insertUser("Slug Owner");
    try {
      const first = await SchedulerService.createEventType({
        userId: owner.id,
        name: "!!!",
        duration: 30,
      });
      const second = await SchedulerService.createEventType({
        userId: owner.id,
        name: "???",
        duration: 30,
      });
      expect(first.slug).toMatch(/^meeting(-\d+)?$/);
      expect(second.slug).toMatch(/^meeting-\d+$/);
    } finally {
      await db.delete(eventType).where(eq(eventType.userId, owner.id));
      await db.delete(user).where(eq(user.id, owner.id));
    }
  });
});
