import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { auth } from "@/lib/auth";
import { db, user } from "@/db";
import { agent, agentHost } from "@/db/schema";

const uid = Math.random().toString(36).slice(2, 7);
const ownerId = `usr_150_host_${uid}`;
const hostId = `host_150_${uid}`;
const agentId = `agent_150_${uid}`;

type AuthApi = { getAgentSession?: (opts: unknown) => Promise<unknown> };
const api = auth.api as unknown as AuthApi;
const original = api.getAgentSession;

describe("Agent Auth session without a user (#150)", () => {
  beforeAll(async () => {
    const now = new Date();
    await db
      .insert(user)
      .values({ id: ownerId, name: "H", email: `${ownerId}@example.com` });
    await db.insert(agentHost).values({
      id: hostId,
      name: "Host",
      userId: ownerId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(agent).values({
      id: agentId,
      name: "userless",
      userId: null,
      hostId,
      publicKey: "k",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  });

  afterAll(async () => {
    api.getAgentSession = original;
    await db.delete(agent).where(eq(agent.id, agentId));
    await db.delete(agentHost).where(eq(agentHost.id, hostId));
    await db.delete(user).where(eq(user.id, ownerId));
  });

  test("is rejected instead of acting as a fake user named after the agent", async () => {
    api.getAgentSession = async () => ({
      agentId,
      userId: null,
      agent: {
        id: agentId,
        capabilityGrants: [
          { capability: "calendar.readonly", status: "active" },
        ],
      },
    });
    const res = await mcpPost(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer agent-jwt",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("invalid_token");
  });
});
