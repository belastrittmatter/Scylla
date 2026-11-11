// Raw DB mirror writes for bookings created on Google Calendar outside BookingService
// (MCP book/reschedule/cancel). No validation or authorization: callers check access first.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { booking, type NewBooking } from "@/db/schema";

/** Insert a DB mirror row for a Google event that was already created. */
export async function recordExternalBooking(values: NewBooking): Promise<void> {
  await db.insert(booking).values(values);
}

/** Move a mirrored booking; `projectId` is only changed when provided (null clears it). */
export async function updateBookingSchedule(
  id: string,
  change: { startTime: Date; endTime: Date; projectId?: string | null },
): Promise<void> {
  const values: Partial<NewBooking> = {
    startTime: change.startTime,
    endTime: change.endTime,
    updatedAt: new Date(),
  };
  if (change.projectId !== undefined) values.projectId = change.projectId;
  await db.update(booking).set(values).where(eq(booking.id, id));
}

/** Mark a mirrored booking cancelled. */
export async function markBookingCancelled(id: string): Promise<void> {
  await db
    .update(booking)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(booking.id, id));
}
