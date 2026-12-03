import { afterEach, describe, expect, test } from "bun:test";
import { db } from "@/db";
import { user, booking } from "@/db/schema";
import { eq } from "drizzle-orm";
import { BookingService } from "@/services/booking";
import { GoogleCalendarService } from "@/services/google-calendar";
import {
  accountCacheKey,
  directoryCache,
} from "@/services/google-calendar/directory-cache";
import { DELETE as cancelBookingHandler } from "@/app/api/bookings/[id]/route";

const originalFetch = globalThis.fetch;
const mockFetch = (fn: (url: URL) => Response) => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    fn(new URL(String(input)))) as unknown as typeof globalThis.fetch;
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  GoogleCalendarService.clearCache();
});

describe("Issue #98 all-day events use the calendar's time zone", () => {
  const listAllDay = async (timeZone?: string) => {
    mockFetch(() =>
      Response.json({
        timeZone,
        items: [
          {
            id: "one",
            start: { date: "2026-11-10" },
            end: { date: "2026-11-11" },
          },
          {
            id: "multi",
            start: { date: "2026-11-10" },
            end: { date: "2026-11-13" },
          },
        ],
      }),
    );
    const events = await GoogleCalendarService.listEvents("primary", {
      accessToken: "t",
    });
    return events.map((e) => [e.start.dateTime, e.end.dateTime]);
  };

  test.each([
    [
      "Asia/Ho_Chi_Minh",
      "2026-11-09T17:00:00.000Z",
      "2026-11-10T17:00:00.000Z",
      "2026-11-12T17:00:00.000Z",
    ],
    [
      "America/New_York",
      "2026-11-10T05:00:00.000Z",
      "2026-11-11T05:00:00.000Z",
      "2026-11-13T05:00:00.000Z",
    ],
    [
      undefined,
      "2026-11-10T00:00:00.000Z",
      "2026-11-11T00:00:00.000Z",
      "2026-11-13T00:00:00.000Z",
    ],
    [
      "Not/AZone",
      "2026-11-10T00:00:00.000Z",
      "2026-11-11T00:00:00.000Z",
      "2026-11-13T00:00:00.000Z",
    ],
  ])(
    "one-day and multi-day events in %s",
    async (zone, start, oneEnd, multiEnd) => {
      expect(await listAllDay(zone)).toEqual([
        [start, oneEnd],
        [start, multiEnd],
      ]);
    },
  );
});

describe("Issue #98 DELETE /api/bookings/[id] cancellation reason", () => {
  const organizerIds: string[] = [];
  afterEach(async () => {
    for (const id of organizerIds) {
      await db.delete(booking).where(eq(booking.organizerUserId, id));
      await db.delete(user).where(eq(user.id, id));
    }
    organizerIds.length = 0;
  });

  const setup = async () => {
    const [organizer] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "Reason Organizer",
        email: `reason-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    organizerIds.push(organizer.id);
    const created = await BookingService.createBooking({
      title: "Reason Sync",
      organizerUserId: organizer.id,
      startTime: new Date(Date.now() + 3_600_000).toISOString(),
      endTime: new Date(Date.now() + 7_200_000).toISOString(),
    });
    const del = (query: string) =>
      cancelBookingHandler(
        new Request(
          `http://localhost:3000/api/bookings/${created.id}${query}`,
          {
            method: "DELETE",
            headers: { "x-user-id": organizer.id },
          },
        ),
        { params: Promise.resolve({ id: created.id }) },
      );
    const stored = async () =>
      (await db.select().from(booking).where(eq(booking.id, created.id)))[0];
    return { del, stored };
  };

  test("?reason= is stored", async () => {
    const { del, stored } = await setup();
    expect((await del("?reason=Room%20flooded")).status).toBe(200);
    expect((await stored()).cancellationReason).toBe("Room flooded");
  });

  test("an explicit empty ?reason= is rejected with 400", async () => {
    const { del, stored } = await setup();
    expect((await del("?reason=")).status).toBe(400);
    expect((await stored()).status).toBe("confirmed");
  });

  test("allSeries=true stores the reason", async () => {
    const { del, stored } = await setup();
    expect((await del("?allSeries=true&reason=Series%20ended")).status).toBe(
      200,
    );
    const row = await stored();
    expect(row.status).toBe("cancelled");
    expect(row.cancellationReason).toBe("Series ended");
  });
});

describe("Issue #98 listResourceRooms pagination and cache", () => {
  const room = (n: number) => ({
    resourceEmail: `room-${n}@resource.calendar.google.com`,
    resourceName: `Room ${n}`,
  });

  test("throws when a page token repeats", async () => {
    let calls = 0;
    mockFetch(() => {
      calls++;
      return Response.json({ items: [room(calls)], nextPageToken: "same" });
    });
    await expect(GoogleCalendarService.listResourceRooms("t")).rejects.toThrow(
      "pagination",
    );
    expect(calls).toBe(2);
  });

  test("throws when the page cap is hit with more pages left", async () => {
    let calls = 0;
    mockFetch(() => {
      calls++;
      return Response.json({
        items: [room(calls)],
        nextPageToken: `p${calls}`,
      });
    });
    await expect(GoogleCalendarService.listResourceRooms("t")).rejects.toThrow(
      "pagination",
    );
    expect(calls).toBe(50);
  });

  test("ignores a non-string nextPageToken", async () => {
    let calls = 0;
    mockFetch(() => {
      calls++;
      return Response.json({ items: [room(calls)], nextPageToken: 42 });
    });
    const rooms = await GoogleCalendarService.listResourceRooms("t");
    expect(calls).toBe(1);
    expect(rooms).toHaveLength(1);
  });

  test("evicts expired entries of other accounts on read", async () => {
    directoryCache.cachedRoomsByAccount.set("stale", {
      data: [],
      expiresAt: Date.now() - 1,
    });
    mockFetch(() => Response.json({ items: [room(1)] }));
    await GoogleCalendarService.listResourceRooms("t");
    expect(directoryCache.cachedRoomsByAccount.has("stale")).toBe(false);
  });
});

describe("Issue #98 accountCacheKey", () => {
  test("hashes the account record's token before falling back to anonymous", () => {
    const a = accountCacheKey({ accountRecord: { accessToken: "token-a" } });
    const b = accountCacheKey({ accountRecord: { accessToken: "token-b" } });
    expect(a).not.toBe("anonymous");
    expect(a).not.toBe(b);
    expect(a).not.toContain("token-a");
    expect(accountCacheKey({})).toBe("anonymous");
  });
});
