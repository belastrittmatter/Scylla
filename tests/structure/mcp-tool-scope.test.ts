import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { Glob } from "bun";
import { findTools, hasToolScope } from "./auth-scan";

const ROOT = join(import.meta.dir, "..", "..");
const files = [
  ...new Glob("src/mcp/**/*.ts").scanSync({ cwd: ROOT, dot: true }),
].sort();

describe("every MCP tool checks its OAuth scope (bug class #99)", () => {
  const tools = files.flatMap((file) =>
    findTools(readFileSync(join(ROOT, file), "utf8")).map((t) => ({
      file,
      ...t,
    })),
  );

  test("tools are discovered", () => {
    expect(tools.length).toBeGreaterThanOrEqual(33);
  });

  test("tool names are unique string literals", () => {
    const names = tools.map((t) => t.name);
    expect(names.filter((n) => n === "<non-literal name>")).toEqual([]);
    expect(names.length).toBe(new Set(names).size);
  });

  for (const t of tools) {
    test(`${t.file}:${t.line} ${t.name}`, () => {
      if (!hasToolScope(t)) {
        throw new Error(
          `MCP tool "${t.name}" (${t.file}:${t.line}) has no scope check. Make the first statement of its handler \`const scopeErr = verifyScope(ctx, "<scope>"); if (scopeErr) return scopeErr;\` (or \`ctx.assertScope("<scope>")\` inside the try), then check resource access (e.g. resolveTeamAndVerifyAccess). See docs/domains/agent-mcp.md.`,
        );
      }
    });
  }
});
