import { afterEach, describe, expect, test } from "bun:test";
import { db } from "@/db";
import { user, schedule } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { SchedulerService } from "@/services/scheduler";

// Owner decision: an explicit caller zone wins, then the saved schedule zone, then Asia/Ho_Chi_Minh.
describe("Issue #98 findSlots time zone precedence", () => {
  // Monday 2027-01-04; New York is UTC-5, Tokyo UTC+9, Ho Chi Minh UTC+7.
  const window = {
    startDate: new Date("2027-01-04T00:00:00Z"),
    endDate: new Date("2027-01-05T00:00:00Z"),
    durationMinutes: 60,
  };
  const userIds: string[] = [];
  const hostWith = async (zone?: string) => {
    const [host] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "Zone Host",
        email: `zone-host-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    userIds.push(host.id);
    if (zone) {
      await db.insert(schedule).values({
        userId: host.id,
        timeZone: zone,
        workingHours: [{ day: 1, start: "09:00", end: "17:00" }],
      });
    }
    return host;
  };
  const firstAndLast = (slots: Array<{ start: string }>) => [
    slots[0]?.start,
    slots.at(-1)?.start,
  ];

  afterEach(async () => {
    await db.delete(schedule).where(inArray(schedule.userId, userIds));
    await db.delete(user).where(inArray(user.id, userIds));
    userIds.length = 0;
  });

  test("an explicit caller time zone wins over the saved schedule zone", async () => {
    const host = await hostWith("Asia/Tokyo");
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [host.id],
      timeZone: "America/New_York",
    });
    // 09:00-17:00 New York.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-04T14:00:00.000Z",
      "2027-01-04T21:00:00.000Z",
    ]);
  });

  test("without an explicit zone the saved schedule zone is used", async () => {
    const host = await hostWith("Asia/Tokyo");
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [host.id],
    });
    // 09:00-17:00 Tokyo.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-04T00:00:00.000Z",
      "2027-01-04T07:00:00.000Z",
    ]);
  });

  test("without an explicit zone or saved schedule Asia/Ho_Chi_Minh is used", async () => {
    const host = await hostWith();
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [host.id],
    });
    // Default working hours 08:00-18:00 Ho Chi Minh.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-04T01:00:00.000Z",
      "2027-01-04T10:00:00.000Z",
    ]);
  });
});
