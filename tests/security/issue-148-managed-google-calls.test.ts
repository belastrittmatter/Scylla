import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { eq } from "drizzle-orm";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { db } from "@/db";
import { booking, user } from "@/db/schema";
import { BookingService } from "@/services/booking";
import { GoogleCalendarService } from "@/services/google-calendar";

// Issue #148 review: managed reschedule/cancel must reach legacy Google ids, never use
// server Google credentials, never hide Google delete failures, and never leak Google's body.
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type Tools = Record<
  string,
  { handler: (a: Record<string, unknown>) => Promise<ToolResult> }
>;

const organizerId = `usr_148g_${crypto.randomUUID()}`;
const SECRET = "ya29.leaked-secret-token";
const at = (h: number) => new Date(Date.UTC(2030, 1, 4, h));

async function tools(): Promise<Tools> {
  const server = await createCalendarMcpServer({
    sub: organizerId,
    scopes: ["*"],
  });
  return (server as unknown as { _registeredTools: Tools })._registeredTools;
}

async function insertBooking(ids: {
  gcalEventId?: string;
  googleEventId?: string;
}) {
  const [row] = await db
    .insert(booking)
    .values({
      title: "148 review",
      organizerUserId: organizerId,
      startTime: at(9),
      endTime: at(10),
      ...ids,
    })
    .returning();
  return row;
}

async function stored(id: string) {
  const [row] = await db.select().from(booking).where(eq(booking.id, id));
  return row;
}

// fetchWithMock only routes to a non-native fetch, so replace it instead of spying.
function mockGoogle(status: number) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: { code: status, message: `backend ${SECRET}`, status: "x" },
      }),
      { status },
    )) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

describe("Issue #148: managed booking Google calls", () => {
  beforeAll(async () => {
    await db.insert(user).values({
      id: organizerId,
      name: "148 Organizer",
      email: `${organizerId}@example.com`,
    });
  });

  afterAll(async () => {
    await db.delete(booking).where(eq(booking.organizerUserId, organizerId));
    await db.delete(user).where(eq(user.id, organizerId));
  });

  it("reschedule and cancel use the legacy googleEventId when gcalEventId is null", async () => {
    const row = await insertBooking({ googleEventId: "legacy_evt_1" });
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      await BookingService.reschedule(row.id, {
        startTime: at(11),
        endTime: at(12),
      });
      expect(updateSpy.mock.calls[0]?.[0]).toBe("legacy_evt_1");
      await BookingService.cancel(row.id);
      expect(deleteSpy.mock.calls[0]?.[0]).toBe("legacy_evt_1");
    } finally {
      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("refuses reschedule and cancel without the organizer's Google token instead of using server credentials", async () => {
    const row = await insertBooking({ gcalEventId: "evt_no_token" });
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    const prev = process.env.CALENDAR_FORCE_LIVE;
    process.env.CALENDAR_FORCE_LIVE = "true";
    try {
      await expect(
        BookingService.reschedule(row.id, {
          startTime: at(13),
          endTime: at(14),
        }),
      ).rejects.toThrow(/not connected/);
      await expect(BookingService.cancel(row.id)).rejects.toThrow(
        /not connected/,
      );
      expect(updateSpy).not.toHaveBeenCalled();
      expect(deleteSpy).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.CALENDAR_FORCE_LIVE;
      else process.env.CALENDAR_FORCE_LIVE = prev;
      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    }
    const after = await stored(row.id);
    expect(after.status).toBe("confirmed");
    expect(after.startTime.toISOString()).toBe(at(9).toISOString());
  });

  it("cancel_meeting reports a Google 503 without leaking its body and keeps the booking active", async () => {
    const row = await insertBooking({ gcalEventId: "evt_503" });
    const restore = mockGoogle(503);
    let res: ToolResult;
    try {
      res = await (
        await tools()
      )["cancel_meeting"].handler({
        eventId: row.id,
      });
    } finally {
      restore();
    }
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("HTTP 503");
    expect(res.content[0].text).not.toContain(SECRET);
    expect((await stored(row.id)).status).toBe("confirmed");
  });

  it("reschedule_meeting reports a Google error without leaking its body", async () => {
    const row = await insertBooking({ gcalEventId: "evt_500" });
    const restore = mockGoogle(500);
    let res: ToolResult;
    try {
      res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: row.id,
        newStart: at(15).toISOString(),
        newEnd: at(16).toISOString(),
      });
    } finally {
      restore();
    }
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("HTTP 500");
    expect(res.content[0].text).not.toContain(SECRET);
    expect((await stored(row.id)).startTime.toISOString()).toBe(
      at(9).toISOString(),
    );
  });
});
