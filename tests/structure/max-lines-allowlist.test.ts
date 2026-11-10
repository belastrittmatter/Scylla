import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  MAX_LINES_ALLOWLIST,
  MAX_LINES_ERROR,
  MAX_LINES_WARN,
} from "../../eslint/max-lines-allowlist.mjs";

const ROOT = join(import.meta.dir, "..", "..");

/** Same count as ESLint `max-lines` (all lines; a trailing empty line is dropped). */
function countLines(file: string): number {
  const lines = readFileSync(join(ROOT, file), "utf8").split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("max-lines allowlist (eslint/max-lines-allowlist.mjs) is shrink-only", () => {
  test("thresholds are warn 300 / error 600", () => {
    expect(MAX_LINES_WARN).toBe(300);
    expect(MAX_LINES_ERROR).toBe(600);
  });

  const entries = Object.entries(MAX_LINES_ALLOWLIST);

  test("allowlist is not empty (sanity) and every entry has a reason", () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const [file, entry] of entries) {
      expect({ file, reason: entry.reason.trim().length > 0 }).toEqual({
        file,
        reason: true,
      });
    }
  });

  for (const [file, entry] of entries) {
    test(`${file} (cap ${entry.max})`, () => {
      if (!existsSync(join(ROOT, file))) {
        throw new Error(
          `${file} is in eslint/max-lines-allowlist.mjs but no longer exists. Remove its entry (or rename it to the new path if it was moved).`,
        );
      }
      const lines = countLines(file);
      if (lines <= MAX_LINES_ERROR) {
        throw new Error(
          `${file} now has ${lines} lines (<= ${MAX_LINES_ERROR}). Remove its entry from eslint/max-lines-allowlist.mjs: the default limit covers it now.`,
        );
      }
      if (lines > entry.max) {
        throw new Error(
          `${file} has ${lines} lines but its allowlist cap is ${entry.max}. The allowlist only shrinks: split the file by responsibility (see docs/guardrails.md) instead of raising the cap.`,
        );
      }
      if (lines < entry.max) {
        throw new Error(
          `${file} shrank to ${lines} lines. Lower its cap in eslint/max-lines-allowlist.mjs from ${entry.max} to ${lines} so it cannot grow back.`,
        );
      }
    });
  }
});
