import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { Glob } from "bun";
import ts from "typescript";
import { LAYERS, LAYER_ALLOWLIST } from "../../eslint/layer-rules.mjs";

const ROOT = join(import.meta.dir, "..", "..");

/** Module specifiers imported at runtime (ignores `import type` and all-inline-type imports). */
function runtimeImports(source: string): string[] {
  const sf = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const clause = st.importClause;
      if (clause?.isTypeOnly) continue;
      const named = clause?.namedBindings;
      const allInlineTypes =
        clause &&
        !clause.name &&
        named &&
        ts.isNamedImports(named) &&
        named.elements.length > 0 &&
        named.elements.every((e) => e.isTypeOnly);
      if (allInlineTypes) continue;
      out.push(st.moduleSpecifier.text);
    }
    if (
      ts.isExportDeclaration(st) &&
      !st.isTypeOnly &&
      st.moduleSpecifier &&
      ts.isStringLiteral(st.moduleSpecifier)
    ) {
      out.push(st.moduleSpecifier.text);
    }
  }
  return out;
}

function matchesModule(spec: string, forbidden: readonly string[]): boolean {
  return forbidden.some((m) => spec === m || spec.startsWith(`${m}/`));
}

function violations(source: string, forbidden: readonly string[]): string[] {
  return runtimeImports(source).filter((s) => matchesModule(s, forbidden));
}

describe("layer scanner self-test", () => {
  const forbidden = ["@/db", "@/services"];
  test("flags runtime and mixed imports", () => {
    expect(violations(`import { db } from "@/db";`, forbidden)).toEqual([
      "@/db",
    ]);
    expect(
      violations(
        `import { X, type Y } from "@/services/team/team-types";`,
        forbidden,
      ),
    ).toEqual(["@/services/team/team-types"]);
  });
  test("ignores type-only imports and look-alike modules", () => {
    expect(
      violations(`import type { Task } from "@/db/schema";`, forbidden),
    ).toEqual([]);
    expect(
      violations(`import { type Task } from "@/db/schema";`, forbidden),
    ).toEqual([]);
    expect(violations(`import { x } from "@/dbx";`, forbidden)).toEqual([]);
    expect(violations(`// import { db } from "@/db";`, forbidden)).toEqual([]);
  });
});

describe("layer allowlist (eslint/layer-rules.mjs) is shrink-only", () => {
  for (const [file, entry] of Object.entries(LAYER_ALLOWLIST)) {
    test(`${file} (${entry.layer})`, () => {
      expect(entry.reason.trim().length).toBeGreaterThan(0);
      const layer = LAYERS[entry.layer];
      if (!existsSync(join(ROOT, file))) {
        throw new Error(
          `${file} is in LAYER_ALLOWLIST (eslint/layer-rules.mjs) but no longer exists. Remove its entry.`,
        );
      }
      const inLayer = layer.files.some((g) => new Glob(g).match(file));
      if (!inLayer) {
        throw new Error(
          `${file} is allowlisted for layer "${entry.layer}" but is not matched by its globs. Remove the entry.`,
        );
      }
      const found = violations(
        readFileSync(join(ROOT, file), "utf8"),
        layer.forbiddenRuntime,
      );
      if (found.length === 0) {
        throw new Error(
          `${file} no longer imports ${layer.forbiddenRuntime.join(" / ")} at runtime. Remove it from LAYER_ALLOWLIST in eslint/layer-rules.mjs so the layer rule protects it again.`,
        );
      }
    });
  }
});
