import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const ROOT = join(import.meta.dir, "..", "..");
const KB = 1024;

// Agents load these into context; keep them small. Move detail into a domain doc or skill instead of raising a budget.
const AGENTS_MD_MAX_BYTES = 12 * KB;
const DOMAIN_DOC_MAX_BYTES = 8 * KB;

const bytes = (file: string) => readFileSync(join(ROOT, file)).byteLength;

describe("instruction size budgets", () => {
  test(`AGENTS.md is at most ${AGENTS_MD_MAX_BYTES} bytes`, () => {
    expect(bytes("AGENTS.md")).toBeLessThanOrEqual(AGENTS_MD_MAX_BYTES);
  });

  const docs = readdirSync(join(ROOT, "docs/domains")).filter((f) =>
    f.endsWith(".md"),
  );

  test("docs/domains has pages (sanity)", () => {
    expect(docs.length).toBeGreaterThan(0);
  });

  for (const doc of docs) {
    test(`docs/domains/${doc} is at most ${DOMAIN_DOC_MAX_BYTES} bytes`, () => {
      expect(bytes(`docs/domains/${doc}`)).toBeLessThanOrEqual(
        DOMAIN_DOC_MAX_BYTES,
      );
    });
  }
});
