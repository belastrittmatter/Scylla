import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import { UserService } from "@/services/user";

const id = crypto.randomUUID();
const stored = `Mixed.Case-${id}@Example.com`;

describe("UserService.getUserByEmail", () => {
  afterAll(async () => {
    await db.delete(user).where(eq(user.id, id));
  });

  test("matches a mixed-case stored email case-insensitively", async () => {
    await db.insert(user).values({ id, name: "Mixed Case", email: stored });
    expect((await UserService.getUserByEmail(stored.toLowerCase()))?.id).toBe(
      id,
    );
    expect(
      (await UserService.getUserByEmail(` ${stored.toUpperCase()} `))?.id,
    ).toBe(id);
  });
});
