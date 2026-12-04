import { beforeAll, describe, expect, test } from "bun:test";
import { mcpTools } from "../test-utils/mcp-client";
import { seedDatabase } from "@/db/seed";

describe("list_event_types without a user (#150)", () => {
  beforeAll(async () => {
    await seedDatabase();
  });

  test("returns isError instead of every user's event types", async () => {
    const tools = await mcpTools({
      scopes: ["calendar.readonly"],
    });
    const res = await tools.list_event_types({});
    expect(res.isError).toBe(true);
    expect(res.content[0].text).not.toContain("slug");
  });
});
