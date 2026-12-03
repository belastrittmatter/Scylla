import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { authorizeMcpOAuthClaims } from "@/app/api/mcp/route";
import { db, user } from "@/db";

const userId = `usr_150_noclient_${Math.random().toString(36).slice(2, 7)}`;

function toolsList(): Request {
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

describe("OAuth token without clientId (#150)", () => {
  beforeAll(async () => {
    await db
      .insert(user)
      .values({ id: userId, name: "N", email: `${userId}@example.com` });
  });
  afterAll(async () => {
    await db.delete(user).where(eq(user.id, userId));
  });

  test("is rejected instead of skipping revocation and consent narrowing", async () => {
    for (const azp of [undefined, ""]) {
      const res = await authorizeMcpOAuthClaims(toolsList(), {
        sub: userId,
        azp,
        scope: "calendar.readonly",
      } as unknown as Parameters<typeof authorizeMcpOAuthClaims>[1]);
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toContain("invalid_token");
    }
  });
});
