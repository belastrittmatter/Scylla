import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { booking, project, team, teamMember, user } from "@/db/schema";
import * as authHelper from "@/actions/auth-helper";
import {
  createBookingAction,
  rescheduleBookingAction,
} from "@/actions/booking-actions";
import { PATCH } from "@/app/api/bookings/[id]/route";
import { GET as calendarGet } from "@/app/api/calendar/route";
import { BookingService } from "@/services/booking";

// #164: a booking's projectId must point at a project whose team the caller belongs to,
// and the calendar must not reveal metadata of projects the caller cannot read.
const tag = crypto.randomUUID().slice(0, 8);
const ids = {
  caller: `bpa-caller-${tag}`,
  victim: `bpa-victim-${tag}`,
  ownTeam: `bpa-own-team-${tag}`,
  victimTeam: `bpa-victim-team-${tag}`,
  ownProject: `bpa-own-proj-${tag}`,
  victimProject: `bpa-victim-proj-${tag}`,
};
let bookingId = "";
const spies: Array<{ mockRestore(): void }> = [];

beforeAll(async () => {
  await db.insert(user).values([
    { id: ids.caller, name: "Caller", email: `${ids.caller}@example.com` },
    { id: ids.victim, name: "Victim", email: `${ids.victim}@example.com` },
  ]);
  await db.insert(team).values([
    { id: ids.ownTeam, name: "Own", slug: ids.ownTeam, ownerId: ids.caller },
    {
      id: ids.victimTeam,
      name: "Victim Team",
      slug: ids.victimTeam,
      ownerId: ids.victim,
    },
  ]);
  await db.insert(teamMember).values([
    { teamId: ids.ownTeam, userId: ids.caller, role: "owner" },
    { teamId: ids.victimTeam, userId: ids.victim, role: "owner" },
  ]);
  await db.insert(project).values([
    {
      id: ids.ownProject,
      name: "Own Project",
      slug: "own",
      teamId: ids.ownTeam,
    },
    {
      id: ids.victimProject,
      name: "Secret Project",
      slug: "secret",
      teamId: ids.victimTeam,
    },
  ]);
});

afterEach(async () => {
  spies.splice(0).forEach((s) => s.mockRestore());
  if (bookingId) await db.delete(booking).where(eq(booking.id, bookingId));
  bookingId = "";
});

afterAll(async () => {
  await db.delete(team).where(inArray(team.id, [ids.ownTeam, ids.victimTeam]));
  await db.delete(user).where(inArray(user.id, [ids.caller, ids.victim]));
});

async function seedBooking(projectId: string | null = null) {
  const start = new Date(Date.now() + 3_600_000);
  const [b] = await db
    .insert(booking)
    .values({
      organizerUserId: ids.caller,
      title: "Caller booking",
      status: "confirmed",
      projectId,
      startTime: start,
      endTime: new Date(start.getTime() + 1_800_000),
    })
    .returning();
  bookingId = b.id;
  return b;
}

async function storedProjectId() {
  const [b] = await db.select().from(booking).where(eq(booking.id, bookingId));
  return b.projectId;
}

function patch(projectId: string) {
  return PATCH(
    new Request(`http://localhost/api/bookings/${bookingId}`, {
      method: "PATCH",
      headers: { "x-user-id": ids.caller },
      body: JSON.stringify({ projectId }),
    }),
    { params: { id: bookingId } },
  );
}

describe("PATCH /api/bookings/[id] projectId authorization", () => {
  test("rejects a project from a team the caller is not in", async () => {
    await seedBooking();
    const res = await patch(ids.victimProject);
    expect(res.status).toBe(403);
    expect(await storedProjectId()).toBeNull();
  });

  test("rejects an unknown project id", async () => {
    await seedBooking();
    const res = await patch("does-not-exist");
    expect(res.status).toBe(403);
    expect(await storedProjectId()).toBeNull();
  });

  test("allows a project from the caller's own team", async () => {
    await seedBooking();
    const res = await patch(ids.ownProject);
    expect(res.status).toBe(200);
    expect(await storedProjectId()).toBe(ids.ownProject);
  });
});

describe("rescheduleBookingAction projectId authorization", () => {
  test("rejects a project from a team the caller is not in", async () => {
    await seedBooking();
    spies.push(
      spyOn(authHelper, "resolveActionUserId").mockResolvedValue(ids.caller),
    );
    const res = await rescheduleBookingAction(bookingId, {
      projectId: ids.victimProject,
    });
    expect(res.success).toBe(false);
    expect(await storedProjectId()).toBeNull();
  });

  test("allows a project from the caller's own team", async () => {
    await seedBooking();
    spies.push(
      spyOn(authHelper, "resolveActionUserId").mockResolvedValue(ids.caller),
    );
    const res = await rescheduleBookingAction(bookingId, {
      projectId: ids.ownProject,
    });
    expect(res.success).toBe(true);
    expect(await storedProjectId()).toBe(ids.ownProject);
  });
});

describe("GET /api/calendar project enrichment", () => {
  async function calendarEvent() {
    const res = await calendarGet(
      new Request("http://localhost/api/calendar", {
        headers: { "x-user-id": ids.caller },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      events: Array<{ id: string; project?: { name: string } }>;
    };
    return body.events.find((e) => e.id === bookingId);
  }

  test("omits metadata of a project the caller cannot read", async () => {
    await seedBooking(ids.victimProject);
    const ev = await calendarEvent();
    expect(ev).toBeDefined();
    expect(ev?.project).toBeUndefined();
    expect(JSON.stringify(ev)).not.toContain("Secret Project");
  });

  test("includes metadata of a project in the caller's team", async () => {
    await seedBooking(ids.ownProject);
    const ev = await calendarEvent();
    expect(ev?.project?.name).toBe("Own Project");
  });
});

describe("an unchanged project link is never written back", () => {
  // The guard skips the membership check for an unchanged link; if another
  // request clears the link before the write, the stale value must not return.
  function clearLinkAfterGuard() {
    const original = BookingService.canLinkProject.bind(BookingService);
    spies.push(
      spyOn(BookingService, "canLinkProject").mockImplementation(
        async (...args) => {
          const allowed = await original(...args);
          await db
            .update(booking)
            .set({ projectId: null })
            .where(eq(booking.id, bookingId));
          return allowed;
        },
      ),
    );
  }

  test("REST PATCH", async () => {
    await seedBooking(ids.victimProject);
    clearLinkAfterGuard();
    const res = await patch(ids.victimProject);
    expect(res.status).toBe(200);
    expect(await storedProjectId()).toBeNull();
  });

  test("Server Action", async () => {
    await seedBooking(ids.victimProject);
    spies.push(
      spyOn(authHelper, "resolveActionUserId").mockResolvedValue(ids.caller),
    );
    clearLinkAfterGuard();
    const res = await rescheduleBookingAction(bookingId, {
      projectId: ids.victimProject,
    });
    expect(res.success).toBe(true);
    expect(await storedProjectId()).toBeNull();
  });
});

test("reschedule leaves the stored link alone when projectId is not given", async () => {
  // A link cleared after reschedule reloads the booking must stay cleared.
  await seedBooking(ids.victimProject);
  const original = BookingService.getBookingById.bind(BookingService);
  spies.push(
    spyOn(BookingService, "getBookingById").mockImplementation(async (id) => {
      const loaded = await original(id);
      await db
        .update(booking)
        .set({ projectId: null })
        .where(eq(booking.id, bookingId));
      return loaded;
    }),
  );
  await BookingService.reschedule(bookingId, { title: "Renamed" });
  expect(await storedProjectId()).toBeNull();
});

describe("createBookingAction projectId authorization", () => {
  async function create(projectId: string) {
    spies.push(
      spyOn(authHelper, "resolveActionUserId").mockResolvedValue(ids.caller),
    );
    const start = new Date(Date.now() + 7_200_000);
    return createBookingAction({
      title: "Created",
      organizerUserId: ids.caller,
      projectId,
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + 1_800_000).toISOString(),
    });
  }

  test("rejects a project from a team the caller is not in", async () => {
    const res = await create(ids.victimProject);
    expect(res.success).toBe(false);
    const linked = await db
      .select()
      .from(booking)
      .where(eq(booking.projectId, ids.victimProject));
    expect(linked).toHaveLength(0);
  });

  test("allows a project from the caller's own team", async () => {
    const res = await create(ids.ownProject);
    expect(res.success).toBe(true);
    bookingId = res.data?.id ?? "";
    expect(await storedProjectId()).toBe(ids.ownProject);
  });
});
