import { afterEach, describe, expect, test } from "bun:test";
import { db } from "@/db";
import { user, schedule } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { SchedulerService } from "@/services/scheduler";
import { POST as findSlotsRoute } from "@/app/api/slots/find/route";

// Owner decision: the search window (date-only startDate/endDate) uses the explicit timeZone,
// else the caller's saved zone, else Asia/Ho_Chi_Minh. Working hours always use each
// attendee's own saved zone (#94).
describe("Issue #98 findSlots time zone precedence", () => {
  const userIds: string[] = [];
  const insertUser = async (zone?: string, hours?: string[]) => {
    const [u] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "Zone User",
        email: `zone-user-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    userIds.push(u.id);
    if (zone) {
      const [start, end] = hours ?? ["00:00", "23:59"];
      await db.insert(schedule).values({
        userId: u.id,
        timeZone: zone,
        workingHours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start, end })),
      });
    }
    return u;
  };
  // Monday 2027-01-04 as a date-only window; 60-minute slots.
  const window = {
    startDate: "2027-01-04",
    endDate: "2027-01-05",
    durationMinutes: 60,
  };
  const ictHour = (iso: string) =>
    Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "numeric",
        hourCycle: "h23",
      }).format(new Date(iso)),
    );
  const firstAndLast = (slots: Array<{ start: string }>) => [
    slots[0]?.start,
    slots.at(-1)?.start,
  ];

  afterEach(async () => {
    await db.delete(schedule).where(inArray(schedule.userId, userIds));
    await db.delete(user).where(inArray(user.id, userIds));
    userIds.length = 0;
  });

  // The attendee works all day in UTC (slots crossing UTC midnight are excluded),
  // so the window alone decides where slots start and stop.
  test("an explicit timeZone sets the window over the caller's saved zone", async () => {
    const caller = await insertUser("Asia/Tokyo");
    const attendee = await insertUser("UTC");
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [attendee.id],
      callerUserId: caller.id,
      timeZone: "America/New_York",
    });
    // 2027-01-04 00:00-24:00 New York = 05:00Z to 05:00Z next day.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-04T05:00:00.000Z",
      "2027-01-05T04:00:00.000Z",
    ]);
  });

  test("without a timeZone the caller's saved zone sets the window", async () => {
    const caller = await insertUser("Asia/Tokyo");
    const attendee = await insertUser("UTC");
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [attendee.id],
      callerUserId: caller.id,
    });
    // 2027-01-04 Tokyo = 2027-01-03T15:00Z to 2027-01-04T15:00Z.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-03T15:00:00.000Z",
      "2027-01-04T14:00:00.000Z",
    ]);
  });

  test("without a timeZone or caller zone the window is Asia/Ho_Chi_Minh", async () => {
    const caller = await insertUser();
    const attendee = await insertUser("UTC");
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [attendee.id],
      callerUserId: caller.id,
    });
    // 2027-01-04 Ho Chi Minh = 2027-01-03T17:00Z to 2027-01-04T17:00Z.
    expect(firstAndLast(slots)).toEqual([
      "2027-01-03T17:00:00.000Z",
      "2027-01-04T16:00:00.000Z",
    ]);
  });

  test("a caller zone never shifts an attendee's own working hours", async () => {
    const attendee = await insertUser("Asia/Ho_Chi_Minh", ["09:00", "17:00"]);
    const slots = await SchedulerService.findSlots({
      ...window,
      attendees: [attendee.id],
      timeZone: "Europe/Berlin",
    });
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(ictHour(s.start)).toBeGreaterThanOrEqual(9);
      expect(ictHour(s.end)).toBeLessThanOrEqual(17);
    }
    // 09:00-17:00 ICT on Monday, inside the Berlin day (2027-01-03T23:00Z onwards).
    expect(firstAndLast(slots)).toEqual([
      "2027-01-04T02:00:00.000Z",
      "2027-01-04T09:00:00.000Z",
    ]);
  });

  test.each(["Europe/Berlin", "America/New_York"])(
    "an attendee without a saved schedule keeps 08:00-18:00 ICT under a %s caller zone",
    async (zone) => {
      const attendee = await insertUser();
      const slots = await SchedulerService.findSlots({
        ...window,
        attendees: [attendee.id],
        timeZone: zone,
      });
      expect(slots.length).toBeGreaterThan(0);
      for (const s of slots) {
        expect(ictHour(s.start)).toBeGreaterThanOrEqual(8);
        expect(ictHour(s.end)).toBeLessThanOrEqual(18);
      }
    },
  );

  test("POST /api/slots/find ignores a client-sent callerUserId", async () => {
    const caller = await insertUser("UTC");
    const other = await insertUser("Asia/Tokyo");
    const res = await findSlotsRoute(
      new Request("http://localhost:3000/api/slots/find", {
        method: "POST",
        headers: { "x-user-id": caller.id, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...window,
          attendees: [caller.id],
          callerUserId: other.id,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const slots = (await res.json()) as Array<{ start: string }>;
    // The window is the real caller's UTC day, not the spoofed Tokyo day.
    expect(slots[0]?.start).toBe("2027-01-04T00:00:00.000Z");
  });

  test("POST /api/slots/find rejects an invalid timeZone with 400", async () => {
    const caller = await insertUser();
    const res = await findSlotsRoute(
      new Request("http://localhost:3000/api/slots/find", {
        method: "POST",
        headers: { "x-user-id": caller.id, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...window,
          attendees: [caller.id],
          timeZone: "Mars/Olympus_Mons",
        }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
