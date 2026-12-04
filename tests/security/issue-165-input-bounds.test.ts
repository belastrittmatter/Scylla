import { beforeAll, describe, expect, it } from "bun:test";
import { GET as searchUsersHandler } from "@/app/api/users/search/route";
import { POST as findSlotsHandler } from "@/app/api/slots/find/route";
import { seedDatabase } from "@/db/seed";
import { SchedulerService } from "@/services/scheduler";
import { findCommonMeetingSlotsSchema, resolveUserSchema } from "@/mcp/schemas";
import { MAX_SLOT_SEARCH_DAYS } from "@/constants/calendar";
import { MAX_USER_SEARCH_QUERY_LENGTH } from "@/lib/validations/user";

const DAY_MS = 24 * 60 * 60 * 1000;
const slotArgs = (startDate: string, endDate: string) => ({
  attendees: ["alex@example.com"],
  durationMinutes: 30,
  startDate,
  endDate,
});

describe("CWE-834: slot search horizon is bounded", () => {
  it("MCP schema rejects ranges over 31 days, unordered and invalid dates", () => {
    const parse = (s: string, e: string) =>
      findCommonMeetingSlotsSchema.safeParse(slotArgs(s, e)).success;
    expect(MAX_SLOT_SEARCH_DAYS).toBe(31);
    expect(parse("2026-01-01", "2026-01-31")).toBe(true);
    expect(parse("2026-01-01", "2026-01-01")).toBe(true);
    expect(parse("2026-01-01T09:00:00Z", "2026-02-01T09:00:00Z")).toBe(true);
    expect(parse("2026-01-01", "2026-02-01")).toBe(false);
    expect(parse("2026-01-01T09:00:00Z", "2026-02-01T09:00:01Z")).toBe(false);
    expect(parse("2026-01-01", "2100-01-01")).toBe(false);
    expect(parse("2026-02-01", "2026-01-01")).toBe(false);
    expect(parse("not-a-date", "2026-01-02")).toBe(false);
    expect(parse("2026-01-01", "+275760-09-13")).toBe(false);
  });

  it("findSlots caps the scan for every caller", async () => {
    // No attendees and no busy data: every 15-minute step is a slot, so the
    // result size equals the number of steps scanned.
    const start = Date.UTC(2026, 0, 1);
    const t = performance.now();
    const slots = await SchedulerService.findSlots({
      attendees: [],
      durationMinutes: 15,
      startDate: new Date(start),
      endDate: new Date(start + 3650 * DAY_MS),
      timeZone: "UTC",
      prefetchedBusy: [],
    });
    expect(performance.now() - t).toBeLessThan(2000);
    expect(slots.length).toBe(MAX_SLOT_SEARCH_DAYS * 96);
    expect(Date.parse(slots[slots.length - 1].end)).toBe(
      start + MAX_SLOT_SEARCH_DAYS * DAY_MS,
    );
  });

  it("findSlots returns nothing for invalid dates", async () => {
    const slots = await SchedulerService.findSlots({
      attendees: [],
      durationMinutes: 15,
      startDate: new Date(Number.NaN),
      endDate: new Date(Date.UTC(2026, 0, 2)),
      timeZone: "UTC",
      prefetchedBusy: [],
    });
    expect(slots).toEqual([]);
  });

  it("POST /api/slots/find rejects ranges over 31 days", async () => {
    await seedDatabase();
    const res = await findSlotsHandler(
      new Request("http://localhost:3000/api/slots/find", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": "usr_alex_rivera",
        },
        body: JSON.stringify(
          slotArgs("2026-01-01T08:00:00.000Z", "2026-02-15T08:00:00.000Z"),
        ),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("31 days");
  });
});

describe("user search query length is bounded", () => {
  beforeAll(async () => {
    await seedDatabase();
  });

  it("resolve_user schema rejects queries over the limit", () => {
    expect(MAX_USER_SEARCH_QUERY_LENGTH).toBe(200);
    const q = (n: number) =>
      resolveUserSchema.safeParse({ query: "a".repeat(n) }).success;
    expect(q(MAX_USER_SEARCH_QUERY_LENGTH)).toBe(true);
    expect(q(MAX_USER_SEARCH_QUERY_LENGTH + 1)).toBe(false);
  });

  it("GET /api/users/search rejects q over the limit with 400", async () => {
    const q = "a@" + ".".repeat(MAX_USER_SEARCH_QUERY_LENGTH);
    const res = await searchUsersHandler(
      new Request(
        `http://localhost:3000/api/users/search?q=${encodeURIComponent(q)}`,
        { headers: { "x-user-id": "usr_alex_rivera" } },
      ),
    );
    expect(res.status).toBe(400);
  });
});
