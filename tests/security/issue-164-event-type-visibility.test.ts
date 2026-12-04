import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { eventType, team, teamMember, user } from "@/db/schema";
import { GET } from "@/app/api/event-types/[slug]/route";

// #164: the detail endpoint applies the list endpoint's rule: own types, teammates'
// types and system templates (null owner) are visible; anything else is a 404.
const tag = crypto.randomUUID().slice(0, 8);
const ids = {
  owner: `etv-owner-${tag}`,
  teammate: `etv-mate-${tag}`,
  stranger: `etv-stranger-${tag}`,
  team: `etv-team-${tag}`,
  custom: `etv-custom-${tag}`,
  system: `etv-system-${tag}`,
};

beforeAll(async () => {
  await db.insert(user).values(
    [ids.owner, ids.teammate, ids.stranger].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  );
  await db
    .insert(team)
    .values({ id: ids.team, name: "T", slug: ids.team, ownerId: ids.owner });
  await db.insert(teamMember).values([
    { teamId: ids.team, userId: ids.owner, role: "owner" },
    { teamId: ids.team, userId: ids.teammate, role: "member" },
  ]);
  await db.insert(eventType).values([
    {
      id: ids.custom,
      userId: ids.owner,
      name: "Private",
      title: "Private",
      slug: `${ids.custom}-slug`,
      duration: 30,
    },
    {
      id: ids.system,
      userId: null,
      name: "System",
      title: "System",
      slug: ids.system,
      duration: 15,
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(eventType)
    .where(inArray(eventType.id, [ids.custom, ids.system]));
  await db
    .delete(user)
    .where(inArray(user.id, [ids.owner, ids.teammate, ids.stranger]));
});

function get(slug: string, caller: string) {
  return GET(
    new Request(`http://localhost/api/event-types/${slug}`, {
      headers: { "x-user-id": caller },
    }),
    { params: { slug } },
  );
}

describe("GET /api/event-types/[slug] visibility", () => {
  for (const caller of ["owner", "teammate"] as const) {
    test(`${caller} sees the custom type and its host`, async () => {
      const res = await get(ids.custom, ids[caller]);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { host: { id: string } };
      expect(body.host.id).toBe(ids.owner);
    });
  }

  test("stranger gets 404 by slug and by id, with no host data", async () => {
    for (const slug of [`${ids.custom}-slug`, ids.custom]) {
      const res = await get(slug, ids.stranger);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(ids.owner);
    }
  });

  test("anyone sees a system template, without a placeholder host", async () => {
    const res = await get(ids.system, ids.stranger);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { host: unknown };
    expect(JSON.stringify(body)).not.toContain("Alex Rivera");
    expect(body.host).toBeNull();
  });
});
