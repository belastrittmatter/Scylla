import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../src/db";
import { booking, user } from "../../src/db/schema";
import {
  markBookingCancelled,
  recordExternalBooking,
  updateBookingSchedule,
} from "../../src/services/booking/booking-record-service";

describe("booking-record-service", () => {
  test("records, reschedules and cancels a mirrored booking", async () => {
    const [organizer] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "Booking Record Test",
        email: `booking-record-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    const gcalId = `gcal-${crypto.randomUUID()}`;
    await recordExternalBooking({
      organizerUserId: organizer.id,
      title: "Mirror",
      startTime: new Date("2030-01-01T10:00:00Z"),
      endTime: new Date("2030-01-01T10:30:00Z"),
      status: "confirmed",
      attendees: [],
      googleEventId: gcalId,
      gcalEventId: gcalId,
    });
    const [row] = await db
      .select()
      .from(booking)
      .where(eq(booking.gcalEventId, gcalId));
    expect(row.status).toBe("confirmed");

    await updateBookingSchedule(row.id, {
      startTime: new Date("2030-01-02T10:00:00Z"),
      endTime: new Date("2030-01-02T11:00:00Z"),
    });
    const [moved] = await db
      .select()
      .from(booking)
      .where(eq(booking.id, row.id));
    expect(moved.startTime.toISOString()).toBe("2030-01-02T10:00:00.000Z");
    expect(moved.projectId).toBe(row.projectId);

    await markBookingCancelled(row.id);
    const [cancelled] = await db
      .select()
      .from(booking)
      .where(eq(booking.id, row.id));
    expect(cancelled.status).toBe("cancelled");
  });
});
