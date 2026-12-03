import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { eq } from "drizzle-orm";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { db } from "@/db";
import { booking, meetingRoom, user } from "@/db/schema";
import { BookingService } from "@/services/booking";
import { GoogleCalendarService } from "@/services/google-calendar";

// fetchWithMock only routes to a non-native fetch, so replace it instead of spying.
function mockFetch(respond: () => Response) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => respond()) as unknown as typeof fetch;
  return {
    mockRestore: () => {
      globalThis.fetch = original;
    },
  };
}

// Issue #148: the MCP booking tools go through BookingService.
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type Tools = Record<
  string,
  { handler: (a: Record<string, unknown>) => Promise<ToolResult> }
>;

const organizerId = `usr_mcp148_${crypto.randomUUID()}`;
const suffix = crypto.randomUUID().slice(0, 8);
const activeRoom = {
  id: `room_mcp148_active_${suffix}`,
  name: "MCP148 Active",
  email: `mcp148-active-${suffix}@resource.calendar.google.com`,
  capacity: 10,
  isActive: true,
};
const inactiveRoom = {
  id: `room_mcp148_inactive_${suffix}`,
  name: "MCP148 Inactive",
  email: `mcp148-inactive-${suffix}@resource.calendar.google.com`,
  capacity: 10,
  isActive: false,
};

async function tools(): Promise<Tools> {
  const server = await createCalendarMcpServer({
    sub: organizerId,
    scopes: ["*"],
  });
  return (server as unknown as { _registeredTools: Tools })._registeredTools;
}

const at = (h: number) => new Date(Date.UTC(2030, 0, 7, h)).toISOString();

describe("Issue #148: MCP booking tools use BookingService", () => {
  beforeAll(async () => {
    await db.insert(user).values({
      id: organizerId,
      name: "MCP148 Organizer",
      email: `mcp148-${suffix}@example.com`,
    });
    await db.insert(meetingRoom).values([activeRoom, inactiveRoom]);
  });

  afterAll(async () => {
    await db.delete(booking).where(eq(booking.organizerUserId, organizerId));
    await db.delete(meetingRoom).where(eq(meetingRoom.id, activeRoom.id));
    await db.delete(meetingRoom).where(eq(meetingRoom.id, inactiveRoom.id));
    await db.delete(user).where(eq(user.id, organizerId));
  });

  it("book_meeting rejects start >= end without creating a Google event", async () => {
    const createSpy = spyOn(GoogleCalendarService, "createEvent");
    try {
      const res = await (
        await tools()
      )["book_meeting"].handler({
        summary: "Backwards",
        start: at(11),
        end: at(10),
        attendees: [],
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("startTime must be before endTime");
      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      createSpy.mockRestore();
    }
  });

  it("book_meeting rejects an inactive room", async () => {
    const createSpy = spyOn(GoogleCalendarService, "createEvent");
    try {
      const res = await (
        await tools()
      )["book_meeting"].handler({
        summary: "Inactive room",
        start: at(10),
        end: at(11),
        attendees: [],
        roomId: inactiveRoom.id,
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("inactive");
      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      createSpy.mockRestore();
    }
  });

  it("book_meeting with only roomId reserves the room on the Google event", async () => {
    const createSpy = spyOn(GoogleCalendarService, "createEvent");
    try {
      const res = await (
        await tools()
      )["book_meeting"].handler({
        summary: "Room by id",
        start: at(12),
        end: at(13),
        attendees: [],
        roomId: activeRoom.id,
      });
      expect(res.isError).toBeFalsy();
      expect(createSpy.mock.calls.at(-1)?.[0].roomEmail).toBe(activeRoom.email);
      const { eventId, hasRoom } = JSON.parse(res.content[0].text);
      expect(hasRoom).toBe(true);
      const [stored] = await db
        .select()
        .from(booking)
        .where(eq(booking.gcalEventId, eventId));
      expect(stored.roomId).toBe(activeRoom.id);
    } finally {
      createSpy.mockRestore();
    }
  });

  it("book_meeting with only roomEmail stores the catalog room id", async () => {
    const res = await (
      await tools()
    )["book_meeting"].handler({
      summary: "Room by email",
      start: at(14),
      end: at(15),
      attendees: [],
      roomEmail: activeRoom.email,
    });
    expect(res.isError).toBeFalsy();
    const { eventId } = JSON.parse(res.content[0].text);
    const [stored] = await db
      .select()
      .from(booking)
      .where(eq(booking.gcalEventId, eventId));
    expect(stored.roomId).toBe(activeRoom.id);
  });

  it("book_meeting rolls back the Google event when the DB insert fails", async () => {
    const createSpy = spyOn(GoogleCalendarService, "createEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    const insertSpy = spyOn(db, "insert").mockImplementation(() => {
      throw new Error("simulated insert failure");
    });
    try {
      const res = await (
        await tools()
      )["book_meeting"].handler({
        summary: "Rollback",
        start: at(16),
        end: at(17),
        attendees: [],
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("simulated insert failure");
      const created = (await createSpy.mock.results.at(-1)?.value) as
        { id: string } | undefined;
      expect(created?.id).toBeTruthy();
      expect(deleteSpy.mock.calls.at(-1)?.[0]).toBe(created?.id);
    } finally {
      insertSpy.mockRestore();
      createSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("book_meeting with an unresolvable projectId returns isError", async () => {
    const createSpy = spyOn(GoogleCalendarService, "createEvent");
    try {
      const res = await (
        await tools()
      )["book_meeting"].handler({
        summary: "Bad project",
        start: at(10),
        end: at(11),
        attendees: [],
        projectId: "no-such-project",
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("no-such-project");
      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      createSpy.mockRestore();
    }
  });

  it("reschedule_meeting rejects a cancelled booking", async () => {
    const created = await BookingService.createBooking({
      title: "To cancel",
      organizerUserId: organizerId,
      startTime: at(8),
      endTime: at(9),
    });
    await BookingService.cancel(created.id);
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: created.id,
        newStart: at(18),
        newEnd: at(19),
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("cancelled");
      expect(updateSpy).not.toHaveBeenCalled();
    } finally {
      updateSpy.mockRestore();
    }
  });

  it("reschedule_meeting rejects start >= end", async () => {
    const created = await BookingService.createBooking({
      title: "Backwards move",
      organizerUserId: organizerId,
      startTime: at(8),
      endTime: at(9),
    });
    const res = await (
      await tools()
    )["reschedule_meeting"].handler({
      eventId: created.id,
      newStart: at(19),
      newEnd: at(18),
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("startTime must be before endTime");
  });

  it("reschedule_meeting with a new roomEmail changes the room in Google and the DB", async () => {
    const created = await BookingService.createBooking({
      title: "Room change",
      organizerUserId: organizerId,
      startTime: at(8),
      endTime: at(9),
    });
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: created.gcalEventId,
        newStart: at(20),
        newEnd: at(21),
        roomEmail: activeRoom.email,
      });
      expect(res.isError).toBeFalsy();
      expect(updateSpy.mock.calls.at(-1)?.[1].roomEmail).toBe(activeRoom.email);
      const [stored] = await db
        .select()
        .from(booking)
        .where(eq(booking.id, created.id));
      expect(stored.roomId).toBe(activeRoom.id);
    } finally {
      updateSpy.mockRestore();
    }
  });

  it("reschedule_meeting reports a failed DB update instead of swallowing it", async () => {
    const created = await BookingService.createBooking({
      title: "DB fails",
      organizerUserId: organizerId,
      startTime: at(8),
      endTime: at(9),
    });
    const updateDbSpy = spyOn(db, "update").mockImplementation(() => {
      throw new Error("simulated update failure");
    });
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: created.id,
        newStart: at(20),
        newEnd: at(21),
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("simulated update failure");
    } finally {
      updateDbSpy.mockRestore();
    }
  });

  it("reschedule_meeting and cancel_meeting return isError for an unknown event", async () => {
    const t = await tools();
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      const resched = await t["reschedule_meeting"].handler({
        eventId: "evt_not_a_booking",
        newStart: at(10),
        newEnd: at(11),
      });
      expect(resched.isError).toBe(true);
      const cancel = await t["cancel_meeting"].handler({
        eventId: "evt_not_a_booking",
      });
      expect(cancel.isError).toBe(true);
      expect(updateSpy).not.toHaveBeenCalled();
      expect(deleteSpy).not.toHaveBeenCalled();
    } finally {
      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("cancel_meeting succeeds when Google says the event is already gone (410)", async () => {
    const created = await BookingService.createBooking({
      title: "Already gone",
      organizerUserId: organizerId,
      startTime: at(8),
      endTime: at(9),
    });
    const fetchSpy = mockFetch(
      () =>
        new Response(JSON.stringify({ error: { code: 410 } }), {
          status: 410,
        }),
    );
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: created.id });
      expect(res.isError).toBeFalsy();
    } finally {
      fetchSpy.mockRestore();
    }
    const [stored] = await db
      .select()
      .from(booking)
      .where(eq(booking.id, created.id));
    expect(stored.status).toBe("cancelled");
  });
});

describe("GoogleCalendarService.deleteEvent", () => {
  it("treats 410 Gone as already deleted", async () => {
    const fetchSpy = mockFetch(() => new Response("", { status: 410 }));
    try {
      await expect(
        GoogleCalendarService.deleteEvent("evt_gone", "primary", "tok"),
      ).resolves.toEqual({ success: true, id: "evt_gone" });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
