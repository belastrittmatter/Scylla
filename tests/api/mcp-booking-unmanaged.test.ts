import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { eq } from "drizzle-orm";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { db } from "@/db";
import { user } from "@/db/schema";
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

// PR #159 / issue #148: Google events without a Scylla booking row (raw path).
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type Tools = Record<
  string,
  {
    annotations?: Record<string, unknown>;
    handler: (a: Record<string, unknown>) => Promise<ToolResult>;
  }
>;

const callerId = `usr_mcp148_raw_${crypto.randomUUID()}`;
const NOT_MANAGED = "Google Calendar event that Scylla does not manage";

async function tools(): Promise<Tools> {
  const server = await createCalendarMcpServer({
    sub: callerId,
    scopes: ["*"],
  });
  return (server as unknown as { _registeredTools: Tools })._registeredTools;
}

function googleEvent(id: string, organizerSelf: boolean) {
  return {
    id,
    organizer: { email: "someone@example.com", self: organizerSelf },
    start: { dateTime: "2030-02-01T10:00:00.000Z" },
    end: { dateTime: "2030-02-01T11:00:00.000Z" },
  };
}

describe("MCP reschedule/cancel on events Scylla does not manage", () => {
  beforeAll(async () => {
    await db.insert(user).values({
      id: callerId,
      name: "MCP148 Raw Caller",
      email: `mcp148-raw-${crypto.randomUUID()}@example.com`,
    });
  });

  afterAll(async () => {
    await db.delete(user).where(eq(user.id, callerId));
  });

  it("both tools are annotated as destructive", async () => {
    const t = await tools();
    expect(t["reschedule_meeting"].annotations).toMatchObject({
      destructiveHint: true,
      readOnlyHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(t["cancel_meeting"].annotations).toMatchObject({
      destructiveHint: true,
      readOnlyHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
  });

  it("reschedules an organizer-owned event on the caller's primary calendar", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_owned", true),
    );
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: "evt_raw_owned",
        newStart: "2030-02-01T12:00:00.000Z",
        newEnd: "2030-02-01T13:00:00.000Z",
      });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain(NOT_MANAGED);
      expect(getSpy.mock.calls.at(-1)?.[0]).toBe("evt_raw_owned");
      expect(updateSpy.mock.calls.at(-1)?.[0]).toBe("evt_raw_owned");
      // Guests are kept: no attendee list is sent, so updateEvent leaves them alone.
      expect(updateSpy.mock.calls.at(-1)?.[1].attendees).toBeUndefined();
      expect(updateSpy.mock.calls.at(-1)?.[1].calendarId).toBeUndefined();
    } finally {
      getSpy.mockRestore();
      updateSpy.mockRestore();
    }
  });

  it("cancels an organizer-owned event on the caller's primary calendar", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_cancel", true),
    );
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: "evt_raw_cancel" });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain(NOT_MANAGED);
      expect(deleteSpy.mock.calls.at(-1)?.[0]).toBe("evt_raw_cancel");
      expect(deleteSpy.mock.calls.at(-1)?.[1]).toBe("primary");
    } finally {
      getSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("refuses events the caller does not organize", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_guest", false),
    );
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      const t = await tools();
      const resched = await t["reschedule_meeting"].handler({
        eventId: "evt_raw_guest",
        newStart: "2030-02-01T12:00:00.000Z",
        newEnd: "2030-02-01T13:00:00.000Z",
      });
      expect(resched.isError).toBe(true);
      expect(resched.content[0].text).toBe(
        "Could not reschedule event evt_raw_guest: you are not its organizer (this event is not managed by Scylla). Ask the organizer to reschedule it, or decline it in Google Calendar.",
      );
      const cancel = await t["cancel_meeting"].handler({
        eventId: "evt_raw_guest",
      });
      expect(cancel.isError).toBe(true);
      expect(cancel.content[0].text).toBe(
        "Could not cancel event evt_raw_guest: you are not its organizer (this event is not managed by Scylla). Ask the organizer to cancel it, or decline it in Google Calendar.",
      );
      expect(updateSpy).not.toHaveBeenCalled();
      expect(deleteSpy).not.toHaveBeenCalled();
    } finally {
      getSpy.mockRestore();
      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("refuses an event that is not on the caller's primary calendar", async () => {
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    const deleteSpy = spyOn(GoogleCalendarService, "deleteEvent");
    try {
      const t = await tools();
      const resched = await t["reschedule_meeting"].handler({
        eventId: "evt_raw_missing",
        newStart: "2030-02-01T12:00:00.000Z",
        newEnd: "2030-02-01T13:00:00.000Z",
      });
      expect(resched.isError).toBe(true);
      expect(resched.content[0].text).toBe(
        "Could not reschedule event evt_raw_missing: the event is not on your primary Google Calendar and no Scylla booking has this id (this event is not managed by Scylla). Check the event id with get_my_agenda.",
      );
      const cancel = await t["cancel_meeting"].handler({
        eventId: "evt_raw_missing",
      });
      expect(cancel.isError).toBe(true);
      expect(cancel.content[0].text).toBe(
        "Could not cancel event evt_raw_missing: the event is not on your primary Google Calendar and no Scylla booking has this id (this event is not managed by Scylla). Check the event id with get_my_agenda.",
      );
      expect(updateSpy).not.toHaveBeenCalled();
      expect(deleteSpy).not.toHaveBeenCalled();
    } finally {
      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("refuses a raw reschedule with start >= end", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_backwards", true),
    );
    const updateSpy = spyOn(GoogleCalendarService, "updateEvent");
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: "evt_raw_backwards",
        newStart: "2030-02-01T13:00:00.000Z",
        newEnd: "2030-02-01T12:00:00.000Z",
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not reschedule event evt_raw_backwards: the new start 2030-02-01T13:00:00.000Z is not before the new end 2030-02-01T12:00:00.000Z (this event is not managed by Scylla). Send a newStart earlier than newEnd.",
      );
      expect(updateSpy).not.toHaveBeenCalled();
    } finally {
      getSpy.mockRestore();
      updateSpy.mockRestore();
    }
  });

  it("a raw cancel that gets 410 Gone counts as success", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_gone", true),
    );
    const fetchSpy = mockFetch(() => new Response("", { status: 410 }));
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: "evt_raw_gone" });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain(NOT_MANAGED);
    } finally {
      getSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  const FAKE_SECRET = "sk_live_FAKE_SECRET_148";
  function googleError(status: number, reason: string) {
    return new Response(
      JSON.stringify({
        error: {
          code: status,
          message: `token ${FAKE_SECRET} rejected`,
          errors: [{ reason, message: FAKE_SECRET }],
        },
      }),
      { status, headers: { "Content-Type": "application/json" } },
    );
  }

  it("reports a deleted event (410 on read) as not found", async () => {
    const fetchSpy = mockFetch(() => googleError(410, "deleted"));
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: "evt_raw_deleted" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not cancel event evt_raw_deleted: the event was not found; it has been deleted (this event is not managed by Scylla). Check the event id with get_my_agenda.",
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("reports a Google read failure with status and reason, never the raw body", async () => {
    const fetchSpy = mockFetch(() => googleError(403, "forbidden"));
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: "evt_raw_forbidden" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not cancel event evt_raw_forbidden: Google Calendar returned HTTP 403 (forbidden) (this event is not managed by Scylla). Check in Google Calendar that you can edit this event, or ask the organizer to cancel it; if it keeps failing, reconnect Google Calendar.",
      );
      expect(res.content[0].text).not.toContain(FAKE_SECRET);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("reports a Google update failure with status and reason, never the raw body", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_limited", true),
    );
    const fetchSpy = mockFetch(() => googleError(429, "rateLimitExceeded"));
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: "evt_raw_limited",
        newStart: "2030-02-01T12:00:00.000Z",
        newEnd: "2030-02-01T13:00:00.000Z",
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not reschedule event evt_raw_limited: Google Calendar returned HTTP 429 (rateLimitExceeded) (this event is not managed by Scylla). Retry later.",
      );
      expect(res.content[0].text).not.toContain(FAKE_SECRET);
    } finally {
      getSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it("reports a Google delete failure with status and reason, never the raw body", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_down", true),
    );
    const fetchSpy = mockFetch(() => googleError(503, "backendError"));
    try {
      const res = await (
        await tools()
      )["cancel_meeting"].handler({ eventId: "evt_raw_down" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not cancel event evt_raw_down: Google Calendar returned HTTP 503 (backendError) (this event is not managed by Scylla). Retry later.",
      );
      expect(res.content[0].text).not.toContain(FAKE_SECRET);
    } finally {
      getSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it("reports a non-JSON Google update failure with HTTP status and never leaks the body", async () => {
    const getSpy = spyOn(GoogleCalendarService, "getEvent").mockResolvedValue(
      googleEvent("evt_raw_html", true),
    );
    const fetchSpy = mockFetch(
      () =>
        new Response(`<html><body>502 ${FAKE_SECRET}</body></html>`, {
          status: 502,
          headers: { "Content-Type": "text/html" },
        }),
    );
    try {
      const res = await (
        await tools()
      )["reschedule_meeting"].handler({
        eventId: "evt_raw_html",
        newStart: "2030-02-01T12:00:00.000Z",
        newEnd: "2030-02-01T13:00:00.000Z",
      });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "Could not reschedule event evt_raw_html: Google Calendar returned HTTP 502 (unknown) (this event is not managed by Scylla). Retry later.",
      );
      expect(res.content[0].text).not.toContain(FAKE_SECRET);
    } finally {
      getSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});
