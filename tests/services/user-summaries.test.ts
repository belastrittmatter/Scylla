import { afterAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import { UserService } from "@/services/user";

const a = crypto.randomUUID();
const b = crypto.randomUUID();

describe("UserService.getUserSummaries", () => {
  afterAll(async () => {
    await db.delete(user).where(inArray(user.id, [a, b]));
  });

  test("returns an empty map for no ids", async () => {
    expect((await UserService.getUserSummaries([])).size).toBe(0);
  });

  test("maps each known id to its name and email", async () => {
    await db.insert(user).values([
      { id: a, name: "Alpha", email: `alpha-${a}@example.com` },
      { id: b, name: "Beta", email: `beta-${b}@example.com` },
    ]);
    const map = await UserService.getUserSummaries([a, b, "missing"]);
    expect(map.size).toBe(2);
    expect(map.get(a)).toEqual({
      name: "Alpha",
      email: `alpha-${a}@example.com`,
    });
    expect(map.get(b)?.name).toBe("Beta");
    expect(map.has("missing")).toBe(false);
  });
});
