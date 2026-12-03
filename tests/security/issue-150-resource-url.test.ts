import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getAuthBaseUrl, getMcpResourceUrl } from "@/lib/mcp-resource";

const saved = {
  auth: process.env.BETTER_AUTH_URL,
  app: process.env.NEXT_PUBLIC_APP_URL,
};

afterEach(() => {
  process.env.BETTER_AUTH_URL = saved.auth;
  process.env.NEXT_PUBLIC_APP_URL = saved.app;
});

describe("MCP resource URL comes from one helper (#150)", () => {
  test("BETTER_AUTH_URL wins over NEXT_PUBLIC_APP_URL", () => {
    process.env.BETTER_AUTH_URL = "https://auth.example.com";
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com";
    expect(getAuthBaseUrl()).toBe("https://auth.example.com");
    expect(getMcpResourceUrl()).toBe("https://auth.example.com/api/mcp");
  });

  test("falls back to NEXT_PUBLIC_APP_URL when BETTER_AUTH_URL is unset", () => {
    delete process.env.BETTER_AUTH_URL;
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com";
    expect(getMcpResourceUrl()).toBe("https://app.example.com/api/mcp");
  });

  test("auth config and MCP route both use the helper, not their own env var", () => {
    for (const file of ["src/lib/auth.ts", "src/app/api/mcp/route.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("@/lib/mcp-resource");
      expect(src).not.toMatch(
        /process\.env\.(BETTER_AUTH_URL|NEXT_PUBLIC_APP_URL)/,
      );
    }
  });
});
