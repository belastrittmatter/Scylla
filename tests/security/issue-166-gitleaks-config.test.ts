import { describe, it, expect, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CONFIG = join(import.meta.dir, "../../.gitleaks.toml");
const gitleaks = Bun.which("gitleaks");
// CI's security job installs gitleaks and sets this so the scan checks never skip there.
const required = process.env.GITLEAKS_REQUIRED === "1";

function randomAlnum(length: number): string {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

// Fixed high-entropy suffix with digits (all-letter values hit a default exclusion); split so the repo scan skips it.
const FIXED_SUFFIX = ["Q7xK2mP9", "vR4tL8wN", "3bY6cH1j", "D5fG0sZe"].join("");

const dirs: string[] = [];
afterAll(() =>
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
);

// Exit code 1 = leaks found, 0 = clean.
function scan(content: string): number {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-config-"));
  dirs.push(dir);
  writeFileSync(join(dir, "sample.env"), content);
  const proc = Bun.spawnSync([
    gitleaks!,
    "dir",
    dir,
    "--config",
    CONFIG,
    "--no-banner",
    "--log-level",
    "error",
  ]);
  return proc.exitCode;
}

describe(".gitleaks.toml", () => {
  it("extends the default gitleaks rules", () => {
    const config = Bun.TOML.parse(readFileSync(CONFIG, "utf-8")) as {
      extend?: { useDefault?: boolean };
    };
    expect(config.extend?.useDefault).toBe(true);
  });

  it("has gitleaks available when required", () => {
    expect(!required || gitleaks !== null).toBe(true);
  });

  // Synthetic credentials are built at runtime so the repo scan never sees them.
  it.skipIf(!gitleaks)("detects a synthetic GitHub token", () => {
    expect(scan(`GITHUB_TOKEN=ghp_${randomAlnum(36)}\n`)).toBe(1);
  });

  it.skipIf(!gitleaks)(
    "detects a secret that only shares a fixture prefix",
    () => {
      expect(
        scan(`BETTER_AUTH_SECRET="ci_dummy_secret_${FIXED_SUFFIX}"\n`),
      ).toBe(1);
    },
  );

  it.skipIf(!gitleaks)("ignores the committed test fixtures", () => {
    const fixtures = [
      "ci_dummy_secret_ci_dummy_secret_32_chars_min",
      "agent_mock_token_123",
      "scoped_access_token_123",
      "session_token_agent_route_test",
      "mock-valid-token",
    ];
    expect(
      scan(fixtures.map((f) => `BETTER_AUTH_SECRET="${f}"`).join("\n")),
    ).toBe(0);
  });
});
