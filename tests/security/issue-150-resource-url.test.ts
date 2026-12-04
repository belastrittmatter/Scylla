import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getAuthBaseUrl, getMcpResourceUrl } from "@/lib/mcp-resource";
import { createRevokedTokenResponse } from "@/services/agent";

const saved = {
  auth: process.env.BETTER_AUTH_URL,
  app: process.env.NEXT_PUBLIC_APP_URL,
};

function restoreEnv(
  key: "BETTER_AUTH_URL" | "NEXT_PUBLIC_APP_URL",
  value: string | undefined,
) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("BETTER_AUTH_URL", saved.auth);
  restoreEnv("NEXT_PUBLIC_APP_URL", saved.app);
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

  test("normalizes trailing slashes, whitespace, and /api/auth paths to origin", () => {
    process.env.BETTER_AUTH_URL = "  https://auth.example.com/  ";
    expect(getAuthBaseUrl()).toBe("https://auth.example.com");
    expect(getMcpResourceUrl()).toBe("https://auth.example.com/api/mcp");

    process.env.BETTER_AUTH_URL = "https://auth.example.com/api/auth";
    expect(getAuthBaseUrl()).toBe("https://auth.example.com");
    expect(getMcpResourceUrl()).toBe("https://auth.example.com/api/mcp");

    process.env.BETTER_AUTH_URL = "https://auth.example.com:8443/api/auth/";
    expect(getAuthBaseUrl()).toBe("https://auth.example.com:8443");
    expect(getMcpResourceUrl()).toBe("https://auth.example.com:8443/api/mcp");

    const challenge = createRevokedTokenResponse(
      "https://auth.example.com/api/auth/",
    );
    expect(challenge.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://auth.example.com/.well-known/oauth-protected-resource/api/mcp"',
    );
  });

  test("falls back safely when BETTER_AUTH_URL is invalid or non-http(s)", () => {
    process.env.BETTER_AUTH_URL = "not-a-valid-url";
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com/";
    expect(getAuthBaseUrl()).toBe("https://app.example.com");

    process.env.BETTER_AUTH_URL = "mailto:admin@example.com";
    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(getAuthBaseUrl()).toBe("http://localhost:3000");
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
