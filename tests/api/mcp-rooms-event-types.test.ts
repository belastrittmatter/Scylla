import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { inArray } from "drizzle-orm";
import { db, user } from "@/db";
import { eventType, meetingRoom } from "@/db/schema";
import { GoogleCalendarService } from "@/services/google-calendar";
import { mcpTools } from "../test-utils/mcp-client";

const uid = Math.random().toString(36).slice(2, 7);
const ownerId = `usr_mcp_rooms_et_${uid}`;
const otherId = `usr_mcp_rooms_et_other_${uid}`;
const locA = `loc-a-${uid}`;
const locB = `loc-b-${uid}`;

const rooms = [
  {
    id: `room_small_${uid}`,
    name: "Small A",
    email: `small-a-${uid}@rooms.test`,
    officeLocation: locA,
    capacity: 4,
  },
  {
    id: `room_large_${uid}`,
    name: "Large A",
    email: `large-a-${uid}@rooms.test`,
    officeLocation: locA,
    capacity: 12,
  },
  {
    id: `room_mid_${uid}`,
    name: "Mid B",
    email: `mid-b-${uid}@rooms.test`,
    officeLocation: locB,
    capacity: 8,
  },
];
const googleRoom = {
  id: `g_room_${uid}`,
  name: "Google B",
  email: `google-b-${uid}@resource.calendar.google.com`,
  capacity: 20,
  features: [],
  building: locB,
};
const ourIds = new Set([...rooms.map((r) => r.id), googleRoom.id]);

async function listRoomIds(args: Record<string, unknown>): Promise<string[]> {
  const tools = await mcpTools({ sub: ownerId, scopes: ["rooms.reservation"] });
  const res = await tools.list_meeting_rooms(args);
  expect(res.isError).toBeFalsy();
  const listed = JSON.parse(res.content[0].text) as Array<{ id: string }>;
  return listed
    .map((r) => r.id)
    .filter((id) => ourIds.has(id))
    .sort();
}

beforeAll(async () => {
  await db.insert(user).values(
    [ownerId, otherId].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
  await db.insert(meetingRoom).values(rooms);
  await db.insert(eventType).values([
    { userId: ownerId, name: "Long sync", slug: `long-${uid}`, duration: 60 },
    { userId: ownerId, name: "Quick chat", slug: `quick-${uid}`, duration: 15 },
    { userId: otherId, name: "Not mine", slug: `other-${uid}`, duration: 30 },
  ]);
});

afterAll(async () => {
  await db.delete(meetingRoom).where(
    inArray(
      meetingRoom.id,
      rooms.map((r) => r.id),
    ),
  );
  // event types cascade with their user
  await db.delete(user).where(inArray(user.id, [ownerId, otherId]));
});

describe("list_event_types over MCP", () => {
  test("returns only the caller's event types, shortest first", async () => {
    const tools = await mcpTools({
      sub: ownerId,
      scopes: ["calendar.readonly"],
    });
    const res = await tools.list_event_types({});
    expect(res.isError).toBeFalsy();
    const types = JSON.parse(res.content[0].text) as Array<{
      slug: string;
      duration: number;
      userId: string;
    }>;
    expect(types.map((t) => t.slug)).toEqual([`quick-${uid}`, `long-${uid}`]);
    expect(types.every((t) => t.userId === ownerId)).toBe(true);
  });

  test("requires calendar.readonly", async () => {
    const tools = await mcpTools({
      sub: ownerId,
      scopes: ["rooms.reservation"],
    });
    const res = await tools.list_event_types({});
    expect(res.isError).toBe(true);
    expect(res.structuredContent?.code).toBe("insufficient_scope");
  });
});

describe("list_meeting_rooms filters over MCP", () => {
  let roomsSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    roomsSpy = spyOn(
      GoogleCalendarService,
      "listResourceRooms",
    ).mockResolvedValue([googleRoom]);
  });
  afterEach(() => roomsSpy.mockRestore());

  test("no filters returns catalog and Google resource rooms", async () => {
    expect(await listRoomIds({})).toEqual([...ourIds].sort());
  });

  test("officeLocation matches case-insensitively, including Google rooms by building", async () => {
    expect(await listRoomIds({ officeLocation: locB.toUpperCase() })).toEqual(
      [googleRoom.id, `room_mid_${uid}`].sort(),
    );
  });

  test("officeLocation 'all' does not filter", async () => {
    expect(await listRoomIds({ officeLocation: "all" })).toEqual(
      [...ourIds].sort(),
    );
  });

  test("minCapacity keeps rooms at or above the headcount", async () => {
    expect(await listRoomIds({ minCapacity: 8 })).toEqual(
      [googleRoom.id, `room_large_${uid}`, `room_mid_${uid}`].sort(),
    );
  });

  test("officeLocation and minCapacity combine", async () => {
    expect(await listRoomIds({ officeLocation: locA, minCapacity: 5 })).toEqual(
      [`room_large_${uid}`],
    );
  });

  test("rejects a non-numeric minCapacity at the protocol boundary", async () => {
    const tools = await mcpTools({
      sub: ownerId,
      scopes: ["rooms.reservation"],
    });
    const res = await tools.list_meeting_rooms({ minCapacity: "8" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("minCapacity");
  });
});
