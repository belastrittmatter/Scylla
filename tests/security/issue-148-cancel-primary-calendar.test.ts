import { describe, expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { db } from "@/db";
import { booking, user } from "@/db/schema";
import { cancelMeetingSchema } from "@/mcp/schemas";
import { BookingService } from "@/services/booking";
import { GoogleCalendarService } from "@/services/google-calendar";

// Issue #148: cancel_meeting used the organizer's token on a caller-chosen calendarId.
describe("Issue #148: cancel_meeting is bound to the primary calendar", () => {
  test("cancelMeetingSchema strips a caller-supplied calendarId", () => {
    const parsed = cancelMeetingSchema.safeParse({
      eventId: "evt_123",
      calendarId: "victim-shared-calendar@group.calendar.google.com",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ eventId: "evt_123" });
      expect("calendarId" in parsed.data).toBe(false);
    }
  });

  test("a caller-supplied calendarId is ignored", async () => {
    const [organizer] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "MCP148 Cancel Owner",
        email: `mcp148-cancel-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      const created = await BookingService.createBooking({
        title: "Primary only",
        organizerUserId: organizer.id,
        startTime: "2030-01-08T10:00:00Z",
        endTime: "2030-01-08T11:00:00Z",
      });
      const server = await createCalendarMcpServer({
        sub: organizer.id,
        scopes: ["*"],
      });
      const tools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            {
              handler: (
                a: Record<string, unknown>,
              ) => Promise<{ isError?: boolean }>;
            }
          >;
        }
      )._registeredTools;

      const res = await tools["cancel_meeting"].handler({
        eventId: created.id,
        calendarId: "victim-shared-calendar@group.calendar.google.com",
      });
      expect(res.isError).toBeFalsy();
      expect(deleteSpy.mock.calls.at(-1)?.[1]).toBe("primary");
    } finally {
      deleteSpy.mockRestore();
      await db
        .delete(booking)
        .where(eq(booking.organizerUserId, organizer.id))
        .catch(() => {});
      await db
        .delete(user)
        .where(eq(user.id, organizer.id))
        .catch(() => {});
    }
  });
});
