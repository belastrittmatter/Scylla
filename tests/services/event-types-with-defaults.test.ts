import { describe, expect, test } from "bun:test";
import { db } from "../../src/db";
import { inArray } from "drizzle-orm";
import { eventType, user } from "../../src/db/schema";
import { SchedulerService } from "../../src/services/scheduler";

async function makeUser() {
  const [u] = await db
    .insert(user)
    .values({
      id: crypto.randomUUID(),
      name: "Event Type Defaults Test",
      email: `et-defaults-${crypto.randomUUID()}@example.com`,
    })
    .returning();
  return u;
}

describe("SchedulerService.getEventTypesWithDefaults", () => {
  test("returns own and system event types but not other users'", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const tag = crypto.randomUUID().slice(0, 8);
    const [mine] = await db
      .insert(eventType)
      .values({
        userId: me.id,
        name: "Mine",
        slug: `mine-${tag}`,
        duration: 45,
      })
      .returning();
    const [theirs] = await db
      .insert(eventType)
      .values({
        userId: other.id,
        name: "Theirs",
        slug: `theirs-${tag}`,
        duration: 15,
      })
      .returning();
    const [system] = await db
      .insert(eventType)
      .values({
        userId: null,
        name: "System",
        slug: `system-${tag}`,
        duration: 5,
      })
      .returning();

    try {
      const items = await SchedulerService.getEventTypesWithDefaults(me.id);
      const ids = items.map((i) => i.id);
      expect(ids).toContain(mine.id);
      expect(ids).toContain(system.id);
      expect(ids).not.toContain(theirs.id);
      const durations = items.map((i) => i.duration);
      expect(durations).toEqual([...durations].sort((a, b) => a - b));
    } finally {
      await db
        .delete(eventType)
        .where(inArray(eventType.id, [mine.id, theirs.id, system.id]));
    }
  });
});
