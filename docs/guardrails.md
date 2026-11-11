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
- Not covered: `src/mcp/context.ts` (MCP composition root), `src/lib/**`, `src/utils/**`.
- Allowlist: `LAYER_ALLOWLIST` in the same file (rule relaxed per file). `tests/structure/layer-allowlist.test.ts` fails when an entry no longer violates.

## Authorization (structure tests)

`tests/structure/auth-scan.ts` parses sources with the TypeScript compiler API (comments and strings never count) and follows same-file helpers.

- `route-auth.test.ts`: every exported HTTP handler in `src/app/**/route.ts` (including `.well-known`) calls `resolveUserId`, `resolveActionUserId`, `auth.api.getSession`, `getAgentSession` or `requireMcpAuth`. Intentionally public handlers live in `PUBLIC_ROUTES` with a justification; stale entries fail.
- `mcp-tool-scope.test.ts`: every `server.registerTool` handler calls `verifyScope`, `ctx.assertScope` or `enforceToolScope`.
- These checks prove identity/scope only. Resource checks (team membership, ownership) are still your job; see the domain doc.
