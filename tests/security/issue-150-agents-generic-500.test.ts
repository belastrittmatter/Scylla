import { describe, expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { GET as listAgents } from "@/app/api/agents/route";
import { POST as revokeAgent } from "@/app/api/agents/revoke/route";
import { POST as updateScopes } from "@/app/api/agents/scopes/route";
import { POST as syncAgents } from "@/app/api/agents/sync/route";

const SECRET = "Failed to decrypt private key: bad secret";

describe("/api/agents/* 500 responses (#150)", () => {
  test("return a generic message and log the error server-side", async () => {
    // Stands in for any internal failure, e.g. the jwks key-decryption error seen in #150.
    const getSession = spyOn(
      auth.api as unknown as { getSession: () => Promise<unknown> },
      "getSession",
    ).mockImplementation(async () => {
      throw new Error(SECRET);
    });
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      const routes: [string, (req: NextRequest) => Promise<Response>][] = [
        ["GET /api/agents", listAgents],
        ["POST /api/agents/revoke", revokeAgent],
        ["POST /api/agents/scopes", updateScopes],
        ["POST /api/agents/sync", syncAgents],
      ];
      for (const [name, handler] of routes) {
        logged.mockClear();
        const res = await handler(
          new NextRequest("http://localhost:3000/api/agents", {
            method: name.startsWith("GET") ? "GET" : "POST",
            body: name.startsWith("GET") ? undefined : "{}",
          }),
        );
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.error).not.toContain("decrypt");
        expect(logged).toHaveBeenCalled();
      }
    } finally {
      getSession.mockRestore();
      logged.mockRestore();
    }
  });
});
