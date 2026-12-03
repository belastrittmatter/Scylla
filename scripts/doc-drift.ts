#!/usr/bin/env bun
/**
 * Doc-drift check (warning only, always exits 0).
 *
 * Rules are parsed at runtime from the `Code paths:` line of each docs/domains/<domain>.md,
 * so the docs are the single source of truth. A domain "drifts" when a file matching its
 * globs changed in a PR but its doc did not.
 *
 * Usage:
 *   CHANGED_FILES='["a.ts"]' bun run scripts/doc-drift.ts   # JSON array or newline list (CI)
 *   bun run scripts/doc-drift.ts --base origin/main         # local: git diff --name-only <ref>...HEAD
 */
import { execFileSync } from "child_process";
import { appendFileSync, readdirSync, readFileSync } from "fs";
import { join } from "path";

export type DomainRule = {
  readonly domain: string;
  readonly doc: string;
  readonly globs: readonly string[];
};
export type DriftWarning = {
  readonly domain: string;
  readonly doc: string;
  readonly files: readonly string[];
};

const DOMAINS_DIR = "docs/domains";

/** `**` crosses directories, `*` stays within a segment; everything else (incl. `[]()`) is literal. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
      } else re += "[^/]*";
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Backticked globs on the `Code paths:` line of a domain doc. */
export function parseCodePaths(markdown: string): string[] {
  const line = markdown.split("\n").find((l) => l.startsWith("Code paths:"));
  if (!line) return [];
  return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

export function loadRules(root: string): DomainRule[] {
  const dir = join(root, DOMAINS_DIR);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => ({
      domain: f.replace(/\.md$/, ""),
      doc: `${DOMAINS_DIR}/${f}`,
      globs: parseCodePaths(readFileSync(join(dir, f), "utf8")),
    }));
}

export function findDocDrift(
  changedFiles: readonly string[],
  rules: readonly DomainRule[],
): DriftWarning[] {
  const changed = new Set(changedFiles);
  const out: DriftWarning[] = [];
  for (const rule of rules) {
    if (changed.has(rule.doc)) continue;
    const res = rule.globs.map(globToRegExp);
    const files = changedFiles.filter((f) => res.some((re) => re.test(f)));
    if (files.length > 0)
      out.push({ domain: rule.domain, doc: rule.doc, files });
  }
  return out;
}

export function formatAnnotations(warnings: readonly DriftWarning[]): string[] {
  return warnings.map(
    (w) =>
      `::warning file=${w.files[0]},title=Doc drift (${w.domain})::${w.files.length} ${w.domain} file(s) changed but ${w.doc} was not updated. Update it, or tick N/A in the PR template.`,
  );
}

export function formatSummary(warnings: readonly DriftWarning[]): string {
  if (warnings.length === 0)
    return "## Doc drift\n\nNo domain code changed without its doc.\n";
  const rows = warnings.map(
    (w) => `| ${w.domain} | \`${w.doc}\` | ${w.files.length} |`,
  );
  return [
    "## Doc drift (warning only)",
    "",
    "| Domain | Doc not updated | Changed files |",
    "| --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

/** JSON array or newline-separated list. */
export function parseChangedFiles(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  }
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

function main(): void {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf("--base");
  let changed: string[];
  if (baseIdx >= 0) {
    const base = args[baseIdx + 1];
    if (!base) {
      console.log(
        "::warning::doc-drift: --base needs a ref, e.g. --base origin/main",
      );
      return;
    }
    changed = parseChangedFiles(
      execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], {
        encoding: "utf8",
      }),
    );
  } else {
    changed = parseChangedFiles(process.env.CHANGED_FILES ?? "");
  }
  const warnings = findDocDrift(changed, loadRules(process.cwd()));
  const lines = formatAnnotations(warnings);
  if (lines.length > 0) console.log(lines.join("\n"));
  else console.log(`doc-drift: ${changed.length} changed file(s), no drift.`);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) appendFileSync(summaryPath, formatSummary(warnings));
}

if (import.meta.main) {
  try {
    main();
  } catch (err) {
    console.log(
      `::warning::doc-drift check failed to run: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  process.exit(0);
}
