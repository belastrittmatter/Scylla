import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { db } from "@/db";
import { booking, meetingRoom, schedule, user } from "@/db/schema";
import { compareSchedulesSchema } from "@/mcp/schemas";
import { GoogleCalendarService } from "@/services/google-calendar";
import { SchedulerService } from "@/services/scheduler";

// #149: MCP slot tools used +07:00 day bounds, read DB errors as free, and dropped room busy times.
type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
};
type Tools = Record<
  string,
  { handler: (args: Record<string, unknown>) => Promise<ToolResult> }
>;

const userId = `usr_149_${crypto.randomUUID()}`;
const email = `issue149-${crypto.randomUUID()}@example.com`;
const roomEmail = `room149-${crypto.randomUUID()}@example.com`;
const resourceEmail = `c_149_${crypto.randomUUID()}@resource.calendar.google.com`;
let roomId = "";
const spies: Array<{ mockRestore: () => void }> = [];

async function tools(): Promise<Tools> {
  const server = await createCalendarMcpServer({ sub: userId, scopes: ["*"] });
  return (server as unknown as { _registeredTools: Tools })._registeredTools;
}

function captureFreeBusy() {
  const spy = spyOn(GoogleCalendarService, "getFreeBusy").mockResolvedValue({});
  spies.push(spy);
  return spy;
}

function failDbSelectFor(
  targetTable: unknown,
  err = new Error("connection refused"),
) {
  const realSelect = db.select.bind(db) as (
    ...args: unknown[]
  ) => ReturnType<typeof db.select>;
  const impl = ((...args: unknown[]) => {
    const builder = realSelect(...args);
    const realFrom = builder.from.bind(builder);
    builder.from = ((table: unknown, ...rest: unknown[]) => {
      if (table === targetTable) {
        const chain: Record<string, unknown> = {
          then: (onFulfilled?: unknown, onRejected?: unknown) =>
            Promise.reject(err).then(onFulfilled as never, onRejected as never),
          catch: (onRejected?: unknown) =>
            Promise.reject(err).catch(onRejected as never),
          finally: (onFinally?: unknown) =>
            Promise.reject(err).finally(onFinally as never),
        };
        for (const m of [
          "where",
          "orderBy",
          "limit",
          "innerJoin",
          "leftJoin",
        ]) {
          chain[m] = () => chain;
        }
        return chain;
      }
      return (realFrom as (...a: unknown[]) => unknown)(table, ...rest);
    }) as typeof builder.from;
    return builder;
  }) as typeof db.select;
  const spy = spyOn(db, "select").mockImplementation(impl);
  spies.push(spy);
  return spy;
}

beforeAll(async () => {
  await db.insert(user).values({ id: userId, name: "Issue 149", email });
  const [room] = await db
    .insert(meetingRoom)
    .values({
      name: "Room 149",
      email: roomEmail,
      googleResourceEmail: resourceEmail,
      capacity: 4,
    })
    .returning();
  roomId = room.id;
});

afterEach(async () => {
  for (const s of spies.splice(0)) s.mockRestore();
  await db.delete(schedule).where(eq(schedule.userId, userId));
});

afterAll(async () => {
  await db.delete(meetingRoom).where(eq(meetingRoom.id, roomId));
  await db.delete(user).where(eq(user.id, userId));
});

describe("Issue #149 MCP slot finding", () => {
  test("an explicit non-ICT timezone sets the day window", async () => {
    const freeBusy = captureFreeBusy();
    const res = await (
      await tools()
    ).find_common_meeting_slots.handler({
      attendees: ["me"],
      durationMinutes: 30,
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      timezone: "Europe/Berlin",
    });
    expect(res.isError).toBeFalsy();
    const [, start, end] = freeBusy.mock.calls[0];
    expect(start.toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-10T23:00:00.000Z");
  });

  test("compare_schedules uses the explicit timezone for its day", async () => {
    const freeBusy = captureFreeBusy();
    const res = await (
      await tools()
    ).compare_schedules.handler({
      targetUser: email,
      date: "2026-12-10",
      timezone: "America/New_York",
    });
    expect(res.isError).toBeFalsy();
    const [, start, end] = freeBusy.mock.calls[0];
    expect(start.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-11T05:00:00.000Z");
  });

  test("without a timezone the caller's saved schedule zone is used", async () => {
    await db.insert(schedule).values({
      userId,
      timeZone: "America/New_York",
      workingHours: [{ day: 4, start: "09:00", end: "17:00" }],
    });
    const freeBusy = captureFreeBusy();
    const res = await (
      await tools()
    ).find_common_meeting_slots.handler({
      attendees: ["me"],
      durationMinutes: 60,
      startDate: "2026-12-10",
      endDate: "2026-12-10",
    });
    expect(res.isError).toBeFalsy();
    const [, start] = freeBusy.mock.calls[0];
    expect(start.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    const slots = res.structuredContent?.mutualSlots as { start: string }[];
    expect(slots[0].start).toBe("2026-12-10T14:00:00.000Z"); // 09:00 New York
  });

  test("compareSchedulesSchema omits timezone and compare_schedules uses saved schedule zone", async () => {
    const parsed = compareSchedulesSchema.parse({
      targetUser: email,
      date: "2026-12-10",
    });
    expect(parsed.timezone).toBeUndefined();

    await db.insert(schedule).values({
      userId,
      timeZone: "America/New_York",
      workingHours: [{ day: 4, start: "09:00", end: "17:00" }],
    });
    const freeBusy = captureFreeBusy();
    const res = await (await tools()).compare_schedules.handler(parsed);
    expect(res.isError).toBeFalsy();
    const [, start, end] = freeBusy.mock.calls[0];
    expect(start.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-11T05:00:00.000Z");
    const slots = res.structuredContent?.mutualSlots as { start: string }[];
    expect(slots[0].start).toBe("2026-12-10T14:00:00.000Z");
  });

  test("slots ending at exact local midnight are not truncated by 1ms", async () => {
    captureFreeBusy();
    // Default working hours are 08:00-18:00 ICT (01:00Z-11:00Z on Thu Dec 10).
    // In Pacific/Pago_Pago (UTC-11), 2026-12-09 runs from Dec 09 11:00Z to Dec 10 11:00Z.
    const res = await (
      await tools()
    ).find_common_meeting_slots.handler({
      attendees: ["me"],
      durationMinutes: 60,
      startDate: "2026-12-09",
      endDate: "2026-12-09",
      timezone: "Pacific/Pago_Pago",
    });
    expect(res.isError).toBeFalsy();
    const slots = res.structuredContent?.mutualSlots as {
      start: string;
      end: string;
    }[];
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[slots.length - 1].end).toBe("2026-12-10T11:00:00.000Z");
  });

  test("an invalid timezone is an error", async () => {
    const res = await (
      await tools()
    ).find_common_meeting_slots.handler({
      attendees: ["me"],
      durationMinutes: 30,
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      timezone: "Mars/Olympus",
    });
    expect(res.isError).toBe(true);
  });

  test.each([
    ["find_common_meeting_slots", "booking", booking],
    ["compare_schedules", "booking", booking],
    ["find_common_meeting_slots", "meeting_room", meetingRoom],
    ["compare_schedules", "meeting_room", meetingRoom],
  ] as const)(
    "%s returns isError when the %s DB lookup fails",
    async (name, _tableName, table) => {
      failDbSelectFor(table);
      const res = await (
        await tools()
      )[name].handler({
        attendees: ["me"],
        targetUser: email,
        durationMinutes: 30,
        startDate: "2026-12-10",
        endDate: "2026-12-10",
        date: "2026-12-10",
        roomId,
      });
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toBeUndefined();
    },
  );

  test("a busy time under the room's googleResourceEmail blocks the slot", async () => {
    const spy = spyOn(GoogleCalendarService, "getFreeBusy").mockImplementation(
      async (emails) =>
        Object.fromEntries(
          emails.map((e) => [
            e,
            e === resourceEmail
              ? [
                  {
                    start: "2026-12-10T02:00:00.000Z",
                    end: "2026-12-10T03:00:00.000Z",
                  },
                ]
              : [],
          ]),
        ),
    );
    spies.push(spy);
    const res = await (
      await tools()
    ).find_common_meeting_slots.handler({
      attendees: ["me"],
      durationMinutes: 30,
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      timezone: "Asia/Ho_Chi_Minh",
      roomId,
    });
    expect(res.isError).toBeFalsy();
    const slots = res.structuredContent?.mutualSlots as {
      start: string;
      end: string;
    }[];
    expect(slots.length).toBeGreaterThan(0);
    const blocked = slots.filter(
      (s) =>
        s.start < "2026-12-10T03:00:00.000Z" &&
        s.end > "2026-12-10T02:00:00.000Z",
    );
    expect(blocked).toEqual([]);
  });

  test("compare_schedules matches roomEmail against googleResourceEmail and blocks busy slots", async () => {
    const spy = spyOn(GoogleCalendarService, "getFreeBusy").mockImplementation(
      async (emails) =>
        Object.fromEntries(
          emails.map((e) => [
            e,
            e === resourceEmail
              ? [
                  {
                    start: "2026-12-10T02:00:00.000Z",
                    end: "2026-12-10T03:00:00.000Z",
                  },
                ]
              : [],
          ]),
        ),
    );
    spies.push(spy);
    const res = await (
      await tools()
    ).compare_schedules.handler({
      targetUser: email,
      date: "2026-12-10",
      durationMinutes: 30,
      timezone: "Asia/Ho_Chi_Minh",
      roomEmail: resourceEmail,
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent?.selectedRoomId).toBe(roomId);
    const slots = res.structuredContent?.mutualSlots as {
      start: string;
      end: string;
    }[];
    expect(slots.length).toBeGreaterThan(0);
    const blocked = slots.filter(
      (s) =>
        s.start < "2026-12-10T03:00:00.000Z" &&
        s.end > "2026-12-10T02:00:00.000Z",
    );
    expect(blocked).toEqual([]);
  });

  test("loadBusy skips Google free/busy when credentials object has no token or accountRecord", async () => {
    const freeBusy = captureFreeBusy();
    const { freeBusy: result } = await SchedulerService.loadBusy({
      start: new Date("2026-12-10T00:00:00.000Z"),
      end: new Date("2026-12-10T12:00:00.000Z"),
      emails: [email],
      userIds: [userId],
      roomIds: [],
      calendarEmails: [email],
      credentials: { accessToken: undefined },
    });
    expect(freeBusy).not.toHaveBeenCalled();
    expect(result).toEqual({});
  });

  test("findSlots with a roomId blocks busy times under googleResourceEmail", async () => {
    const spy = spyOn(GoogleCalendarService, "getFreeBusy").mockImplementation(
      async (emails) => ({
        [resourceEmail]: emails.includes(resourceEmail)
          ? [
              {
                start: "2026-12-10T02:00:00.000Z",
                end: "2026-12-10T03:00:00.000Z",
              },
            ]
          : [],
      }),
    );
    spies.push(spy);
    const slots = await SchedulerService.findSlots({
      attendees: [email],
      durationMinutes: 30,
      startDate: "2026-12-10",
      endDate: "2026-12-11",
      timeZone: "Asia/Ho_Chi_Minh",
      roomId,
      accessToken: "test-token",
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.map((s) => s.start)).not.toContain("2026-12-10T02:00:00.000Z");
  });

  test("get_my_agenda uses the timezone argument for its day bounds", async () => {
    const spy = spyOn(GoogleCalendarService, "listEvents").mockResolvedValue(
      [],
    );
    spies.push(spy);
    const res = await (
      await tools()
    ).get_my_agenda.handler({
      date: "2026-12-10",
      days: 2,
      timezone: "Europe/Berlin",
    });
    expect(res.isError).toBeFalsy();
    const opts = spy.mock.calls[0][1] as { timeMin: Date; timeMax: Date };
    expect(opts.timeMin.toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(opts.timeMax.toISOString()).toBe("2026-12-11T23:00:00.000Z");
  });

  test("get_my_agenda rejects an invalid timezone", async () => {
    const res = await (
      await tools()
    ).get_my_agenda.handler({
      date: "2026-12-10",
      timezone: "Not/AZone",
    });
    expect(res.isError).toBe(true);
  });
});
