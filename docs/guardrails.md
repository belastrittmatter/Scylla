# Guardrails

Mechanical checks that fail CI with a message stating the fix. Allowlists are tracked debt and only shrink: never add entries or raise caps; fix the code instead.

## File size (ESLint)

- `guardrails/max-lines` warns above 300 lines; `guardrails/max-lines-hard` errors above 600 (all lines count, like `wc -l`). Config: `eslint/guardrails.mjs`.
- Fix: split the file by responsibility (one module per concern, grouped by domain).
- Allowlist: `eslint/max-lines-allowlist.mjs` caps each existing offender at its current size. `tests/structure/max-lines-allowlist.test.ts` fails when an entry's file is gone, is now <= 600 lines (remove the entry) or shrank (lower the cap).
- Vendored `src/components/reui/**` and `src/components/ui/**` are excluded (separate follow-up).

## Layers (ESLint `@typescript-eslint/no-restricted-imports`)

Defined in `eslint/layer-rules.mjs`. `import type` is always allowed.

- Client (`src/components/**`, `src/hooks/**`): no runtime `@/db*` or `@/services*`; never `@/lib/auth` (use `@/lib/auth-client`) or `@/lib/team-pages`. Move pure runtime values to `src/lib/domain/*`.
- Server entry points (`src/app/**/route.ts`, `src/app/api/**`, `src/actions/**`, `src/mcp/tools/**`): no runtime `@/db*` or `drizzle-orm`. Add or reuse a function in `src/services/<domain>/`.
- Not covered: `src/mcp/context.ts` (MCP composition root), `src/lib/**`, `src/utils/**`, pages and server components (`page.tsx`, `layout.tsx`), dynamic `import()`, and relative imports such as `../db` (the rules match `@/` specifiers only).
- Allowlist: `LAYER_ALLOWLIST` in the same file (rule relaxed per file). `tests/structure/layer-allowlist.test.ts` fails when an entry no longer violates.

## Authorization (structure tests)

`tests/structure/auth-scan.ts` parses sources with the TypeScript compiler API (comments and strings never count) and follows same-file helpers.

The check is structural, not flow analysis: the call must be a statement in the handler's top-level body (expression statement, variable initialiser, assignment, `if (!(await x()))` guard or `return x()`; statements of a top-level `try` count), awaited when the handler is async for route checks, or a top-level call to a same-file helper that satisfies the same rule. Calls in branches, loops or closures do not count. It does not prove the result is used (e.g. that a falsy session returns 401).

- `route-auth.test.ts`: every exported HTTP handler in `src/app/**/route.ts` (including `.well-known`) calls `resolveUserId`, `resolveActionUserId`, `auth.api.getSession`, `auth.api.getAgentSession` or `requireMcpAuth` (also via a same-file `const h = requireMcpAuth(...)` wrapper); `getSession` on any other receiver does not count. Intentionally public handlers live in `PUBLIC_ROUTES` with a justification; stale entries fail.
- `mcp-tool-scope.test.ts`: every `server.registerTool` handler calls `verifyScope`, `ctx.assertScope` or `enforceToolScope`.
- These checks prove identity/scope only. Resource checks (team membership, ownership) are still your job; see the domain doc.

## Instruction size (structure test)

`tests/structure/instruction-size.test.ts` caps what agents load into context: `AGENTS.md` at 12 KB, each `docs/domains/*.md` at 8 KB and each `.ai/skills/*/SKILL.md` at 500 lines (put long reference material in a file next to the skill). When a page hits its budget, cut what the code already shows (file lists, schema columns) or move detail into a skill; do not raise the cap.

## Doc drift (CI warning)

`scripts/doc-drift.ts` (job `doc-drift` in `.github/workflows/ci.yml`, pull requests only) warns when a file matching a domain's `Code paths:` line changed but that domain's `docs/domains/<x>.md` did not. The globs are parsed from the docs at runtime, so the docs are the single source of truth; `tests/scripts/doc-drift.test.ts` fails when a glob matches no tracked file (stale path). Output: `::warning` annotations plus a step summary.

- Warning only: the job is `continue-on-error`, always exits 0 and is not part of the `ci` gate. It stays a warning: changed code does not always need a doc change, and the PR template checkbox ("Updated the relevant `docs/` page, or N/A") covers that.
- Local run: `bun run scripts/doc-drift.ts --base origin/main`.
- `Code paths:` lists only where invariants live: services, actions, MCP tools, API routes and the schema (no UI, hooks or pages, which would make the warning noise). Only changed files matching it count; a new service or tool file outside the existing globs needs adding to the line.
