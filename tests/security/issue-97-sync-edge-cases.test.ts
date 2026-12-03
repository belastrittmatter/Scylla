import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { db } from "@/db";
import { user, account, booking } from "@/db/schema";
import { eq } from "drizzle-orm";
import { GoogleCalendarService } from "@/services/google-calendar";
import { GET as calendarGet } from "@/app/api/calendar/route";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { reconcileDeletedGoogleEvents } from "@/utils/calendar-sync-reconciler";

// Edge cases from review of #97; split from issue-97-calendar-sync-resilience.test.ts (300-line guardrail).
const originalFetch = globalThis.fetch;
const mockFetch = (fn: (url: URL) => Response | Promise<Response>) => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    fn(new URL(String(input)))) as unknown as typeof globalThis.fetch;
};
const userIds: string[] = [];

/** A user with a Google account and one confirmed booking linked to `gcalEventId`. */
async function seedBooking(
  gcalEventId: string,
  start = new Date(Date.now() + 3_600_000),
  end = new Date(Date.now() + 7_200_000),
) {
  const [u] = await db
    .insert(user)
    .values({
      id: crypto.randomUUID(),
      name: "Edge Case User",
      email: `edge-${crypto.randomUUID()}@example.com`,
    })
    .returning();
  userIds.push(u.id);
  await db.insert(account).values({
    id: crypto.randomUUID(),
    userId: u.id,
    providerId: "google",
    accountId: `google-${u.id}`,
    accessToken: "test-token",
  });
  const [b] = await db
    .insert(booking)
    .values({
      organizerUserId: u.id,
      title: "Edge Case Booking",
      status: "confirmed",
      startTime: start,
      endTime: end,
      gcalEventId,
    })
    .returning();
  return { userId: u.id, bookingId: b.id };
}

async function syncAndReadStatus(userId: string, bookingId: string) {
  const res = await calendarGet(
    new Request("http://localhost:3000/api/calendar", {
      headers: { "x-user-id": userId },
    }),
  );
  expect(res.status).toBe(200);
  const [row] = await db
    .select()
    .from(booking)
    .where(eq(booking.id, bookingId));
  return row.status;
}

const page = (items: unknown[], nextPageToken?: string) =>
  Response.json({ items, nextPageToken });

afterEach(async () => {
  globalThis.fetch = originalFetch;
  for (const id of userIds) {
    await db.delete(booking).where(eq(booking.organizerUserId, id));
    await db.delete(account).where(eq(account.userId, id));
    await db.delete(user).where(eq(user.id, id));
  }
  userIds.length = 0;
});

describe("Issue #97 sync edge cases", () => {
  test.each(["500", "network"])(
    "a booking on page 2 stays confirmed when page 2 fails (%s)",
    async (failure) => {
      const { userId, bookingId } = await seedBooking("evt-on-page-2");
      mockFetch((url) => {
        if (!url.pathname.endsWith("/events")) return Response.json({});
        if (!url.searchParams.get("pageToken")) {
          return page([{ id: "evt-on-page-1", status: "confirmed" }], "p2");
        }
        if (failure === "network") throw new TypeError("fetch failed");
        return Response.json(
          { error: { message: "Backend Error" } },
          { status: 500 },
        );
      });

      expect(await syncAndReadStatus(userId, bookingId)).toBe("confirmed");
    },
  );

  test("a transparent all-day primary event keeps its booking confirmed", async () => {
    const day = new Date(Date.now() + 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const next = new Date(Date.parse(day) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const { userId, bookingId } = await seedBooking(
      "evt-transparent-allday",
      new Date(`${day}T00:00:00Z`),
      new Date(`${day}T12:00:00Z`),
    );
    mockFetch((url) =>
      url.pathname.endsWith("/events")
        ? page([
            {
              id: "evt-transparent-allday",
              status: "confirmed",
              transparency: "transparent",
              start: { date: day },
              end: { date: next },
            },
          ])
        : Response.json({}),
    );

    expect(await syncAndReadStatus(userId, bookingId)).toBe("confirmed");
  });

  describe("listEvents", () => {
    test("throws on a network rejection", async () => {
      mockFetch(() => {
        throw new TypeError("fetch failed");
      });
      await expect(
        GoogleCalendarService.listEvents("primary", { accessToken: "t" }),
      ).rejects.toThrow();
    });

    test("throws when no access token is available", async () => {
      const saved = { ...process.env };
      process.env.CALENDAR_FORCE_LIVE = "true";
      delete process.env.GOOGLE_ACCESS_TOKEN;
      delete process.env.GOOGLE_REFRESH_TOKEN;
      try {
        await expect(
          GoogleCalendarService.listEvents("primary"),
        ).rejects.toThrow("access token is required");
      } finally {
        process.env = saved;
      }
    });

    test("the error carries the status, not Google's response body", async () => {
      mockFetch(() =>
        Response.json(
          { error: { message: "secret-detail-xyz" } },
          { status: 503 },
        ),
      );
      const err = await GoogleCalendarService.listEvents("primary", {
        accessToken: "t",
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toContain("503");
      expect((err as Error).message).not.toContain("secret-detail-xyz");
    });

    test("throws when a page token repeats", async () => {
      let calls = 0;
      mockFetch(() => {
        calls++;
        return page([{ id: `evt-${calls}` }], "same-token");
      });
      await expect(
        GoogleCalendarService.listEvents("primary", { accessToken: "t" }),
      ).rejects.toThrow("pagination");
      expect(calls).toBe(2);
    });

    test("throws when the page cap is hit with more pages left", async () => {
      let calls = 0;
      mockFetch(() => {
        calls++;
        return page([{ id: `evt-${calls}` }], `token-${calls}`);
      });
      await expect(
        GoogleCalendarService.listEvents("primary", { accessToken: "t" }),
      ).rejects.toThrow("pagination");
      expect(calls).toBe(50);
    });
  });

  test("the reconciler matches a booking stored with a gcal- prefix", async () => {
    const start = new Date(Date.now() + 3_600_000);
    const end = new Date(Date.now() + 7_200_000);
    const { bookingId } = await seedBooking("gcal-evt-prefixed", start, end);
    const cancelled = await reconcileDeletedGoogleEvents({
      bookings: [
        {
          id: bookingId,
          gcalEventId: "gcal-evt-prefixed",
          googleEventId: null,
          startTime: start,
          endTime: end,
          status: "confirmed",
        },
      ],
      activeGcalIds: new Set(["evt-prefixed"]),
      timeMinIso: new Date(Date.now()).toISOString(),
      timeMaxIso: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(cancelled.has(bookingId)).toBe(false);
  });

  test("get_my_agenda returns isError when listEvents throws", async () => {
    const { userId } = await seedBooking("evt-agenda");
    const spy = spyOn(GoogleCalendarService, "listEvents").mockRejectedValue(
      new Error("Google Calendar listEvents failed with HTTP 500"),
    );
    try {
      const server = await createCalendarMcpServer({
        sub: userId,
        scopes: ["*"],
      });
      const tools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            {
              handler: (args: Record<string, unknown>) => Promise<{
                isError?: boolean;
                content: Array<{ text: string }>;
              }>;
            }
          >;
        }
      )._registeredTools;
      const res = await tools["get_my_agenda"].handler({ date: "2026-10-20" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("could not fetch Google Calendar");
    } finally {
      spy.mockRestore();
    }
  });
});
