import { beforeAll, describe, expect, test } from "bun:test";
import { createCalendarMcpServer } from "@/app/api/mcp/route";
import { seedDatabase } from "@/db/seed";

type Tool = {
  handler: (
    args: Record<string, unknown>,
  ) => Promise<{ isError?: boolean; content: { text: string }[] }>;
};

describe("list_event_types without a user (#150)", () => {
  beforeAll(async () => {
    await seedDatabase();
  });

  test("returns isError instead of every user's event types", async () => {
    const server = await createCalendarMcpServer({
      scopes: ["calendar.readonly"],
    });
    const tools = (
      server as unknown as { _registeredTools: Record<string, Tool> }
    )._registeredTools;
    const res = await tools["list_event_types"].handler({});
    expect(res.isError).toBe(true);
    expect(res.content[0].text).not.toContain("slug");
  });
});
