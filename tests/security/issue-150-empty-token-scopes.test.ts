import { describe, expect, test } from "bun:test";
import { resolveTokenScopes } from "@/services/agent";

describe("OAuth token with no scopes (#150)", () => {
  test("gets no access, not the user's full consent", () => {
    expect(
      resolveTokenScopes([], ["calendar.readonly", "tasks.write"]),
    ).toEqual([]);
  });
});
