import { describe, expect, test } from "bun:test";
import { GET as getEventTypeBySlug } from "../../src/app/api/event-types/[slug]/route";

const url = "http://localhost:3000/api/event-types/does-not-exist";

describe("GET /api/event-types/[slug]", () => {
  test("rejects unauthenticated requests with 401", async () => {
    const res = await getEventTypeBySlug(new Request(url), {
      params: { slug: "does-not-exist" },
    });
    expect(res.status).toBe(401);
  });

  test("authenticated request reaches the lookup (404 for unknown slug)", async () => {
    const res = await getEventTypeBySlug(
      new Request(url, { headers: { "x-user-id": "usr_alex_rivera" } }),
      { params: { slug: "does-not-exist" } },
    );
    expect(res.status).toBe(404);
  });
});
