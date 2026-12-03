import { describe, expect, test } from "bun:test";
import { execFileSync } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
import {
  type DomainRule,
  formatAnnotations,
  findDocDrift,
  globToRegExp,
  loadRules,
  parseChangedFiles,
  parseCodePaths,
} from "../../scripts/doc-drift";

const ROOT = join(import.meta.dir, "..", "..");

const RULES: DomainRule[] = [
  {
    domain: "team",
    doc: "docs/domains/team.md",
    globs: [
      "src/services/team/**",
      "src/app/(auth)/teams/[slug]/page.tsx",
      "src/hooks/use-teams.ts",
    ],
  },
  {
    domain: "task",
    doc: "docs/domains/task.md",
    globs: ["src/services/task/**", "src/mcp/tools/task-*.ts"],
  },
  { domain: "mcp", doc: "docs/domains/agent-mcp.md", globs: ["src/mcp/**"] },
];

describe("globToRegExp", () => {
  test("** crosses directories, * does not", () => {
    expect(globToRegExp("src/a/**").test("src/a/b/c.ts")).toBe(true);
    expect(globToRegExp("src/a/*.ts").test("src/a/b/c.ts")).toBe(false);
    expect(
      globToRegExp("src/mcp/tools/task-*.ts").test(
        "src/mcp/tools/task-crud.ts",
      ),
    ).toBe(true);
  });
  test("brackets, parens and dots are literal", () => {
    expect(
      globToRegExp("src/(auth)/[slug]/page.tsx").test(
        "src/(auth)/[slug]/page.tsx",
      ),
    ).toBe(true);
    expect(
      globToRegExp("src/(auth)/[slug]/page.tsx").test("src/auth/s/page.tsx"),
    ).toBe(false);
    expect(globToRegExp("a.ts").test("axts")).toBe(false);
  });
});

describe("parseCodePaths", () => {
  test("extracts backticked globs from the Code paths line only", () => {
    const md = "# T\n\nCode paths: `a/**` `b/c.ts`\n\nOther `not/this`\n";
    expect(parseCodePaths(md)).toEqual(["a/**", "b/c.ts"]);
  });
  test("returns [] when the line is missing", () => {
    expect(parseCodePaths("# T\n")).toEqual([]);
  });
});

describe("findDocDrift", () => {
  test("warns when domain code changed without its doc", () => {
    const out = findDocDrift(["src/services/team/x.ts"], RULES);
    expect(out).toEqual([
      {
        domain: "team",
        doc: "docs/domains/team.md",
        files: ["src/services/team/x.ts"],
      },
    ]);
  });
  test("no warning when the doc changed too", () => {
    expect(
      findDocDrift(["src/services/team/x.ts", "docs/domains/team.md"], RULES),
    ).toEqual([]);
  });
  test("a file in several domains warns for each", () => {
    const out = findDocDrift(["src/mcp/tools/task-crud.ts"], RULES);
    expect(out.map((w) => w.domain).sort()).toEqual(["mcp", "task"]);
  });
  test("updating one domain doc does not silence another", () => {
    const out = findDocDrift(
      ["src/mcp/tools/task-crud.ts", "docs/domains/task.md"],
      RULES,
    );
    expect(out.map((w) => w.domain)).toEqual(["mcp"]);
  });
  test("docs-only, test-only and unrelated changes produce nothing", () => {
    expect(
      findDocDrift(
        ["README.md", "tests/services/team.test.ts", "package.json"],
        RULES,
      ),
    ).toEqual([]);
  });
  test("matches literal bracket/paren paths", () => {
    expect(
      findDocDrift(["src/app/(auth)/teams/[slug]/page.tsx"], RULES),
    ).toHaveLength(1);
  });
});

describe("formatAnnotations", () => {
  test("emits one ::warning per domain with the exact format", () => {
    const lines = formatAnnotations([
      {
        domain: "team",
        doc: "docs/domains/team.md",
        files: ["src/a.ts", "src/b.ts"],
      },
    ]);
    expect(lines).toEqual([
      "::warning file=src/a.ts,title=Doc drift (team)::2 team file(s) changed but docs/domains/team.md was not updated. Update it, or tick N/A in the PR template.",
    ]);
  });
  test("empty for no warnings", () => {
    expect(formatAnnotations([])).toEqual([]);
  });
});

describe("parseChangedFiles", () => {
  test("accepts JSON arrays and newline lists", () => {
    expect(parseChangedFiles('["a","b"]')).toEqual(["a", "b"]);
    expect(parseChangedFiles("a\n\nb\n")).toEqual(["a", "b"]);
    expect(parseChangedFiles("")).toEqual([]);
  });
});

describe("rules derived from docs/domains (no stale Code paths)", () => {
  const rules = loadRules(ROOT);
  const tracked = execFileSync("git", ["ls-files"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);

  test("one rule per domain doc, each with globs", () => {
    expect(rules.length).toBeGreaterThanOrEqual(8);
    for (const r of rules) {
      expect(existsSync(join(ROOT, r.doc))).toBe(true);
      expect(r.globs.length).toBeGreaterThan(0);
    }
  });

  test("Code paths stay on services, actions, tools, routes and schema (no UI)", () => {
    const ui = rules.flatMap((r) =>
      r.globs.filter((g) => /^src\/(components|hooks)\/|^src\/app\/\(/.test(g)),
    );
    expect(ui).toEqual([]);
  });

  for (const r of loadRules(ROOT)) {
    for (const g of r.globs) {
      test(`${r.domain}: ${g} matches at least one tracked file`, () => {
        const re = globToRegExp(g);
        expect(tracked.some((f) => re.test(f))).toBe(true);
      });
    }
  }
});
