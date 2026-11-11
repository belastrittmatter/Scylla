import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "fs";
import { join } from "path";

const ROOT = join(import.meta.dir, "..", "..");
const SKILLS = join(ROOT, ".ai", "skills");
const CLAUDE_SKILLS = join(ROOT, ".claude", "skills");

/** Minimal frontmatter reader: `key: value` lines between the first two `---` fences. */
function frontmatter(source: string): Record<string, string> | null {
  const m = source.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const out: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

const names = readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

describe("project skills (.ai/skills)", () => {
  test("skills exist", () => {
    expect(names.length).toBeGreaterThan(0);
  });

  for (const name of names) {
    describe(name, () => {
      const file = join(SKILLS, name, "SKILL.md");

      test("has SKILL.md with name matching its directory and a description", () => {
        expect(existsSync(file)).toBe(true);
        const fm = frontmatter(readFileSync(file, "utf8"));
        expect(fm).not.toBeNull();
        expect(fm?.name).toBe(name);
        expect((fm?.description ?? "").length).toBeGreaterThan(20);
      });

      test(".claude/skills entry resolves to the canonical directory", () => {
        const link = join(CLAUDE_SKILLS, name);
        if (!existsSync(link)) {
          throw new Error(
            `Missing .claude/skills/${name}. Run: ln -s ../../.ai/skills/${name} .claude/skills/${name}`,
          );
        }
        expect(lstatSync(link).isSymbolicLink()).toBe(true);
        expect(realpathSync(link)).toBe(realpathSync(join(SKILLS, name)));
      });
    });
  }

  test("no orphan entries in .claude/skills", () => {
    for (const entry of readdirSync(CLAUDE_SKILLS)) {
      expect(names).toContain(entry);
    }
  });
});
