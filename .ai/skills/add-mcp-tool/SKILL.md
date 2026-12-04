---
name: add-mcp-tool
description: Editing src/mcp/tools/** to add or change an MCP tool (a new agent-callable action such as get_project or book_meeting). Covers the scope check every handler needs, registration, services layering, and the tests that must pass.
---

# Add an MCP tool

Read `docs/domains/agent-mcp.md` first (scope algebra, context, gotchas), then the domain doc for what the tool touches.

## Steps

1. **Failing test first** in `tests/api/mcp-<area>.test.ts` (see `mcp-project-crud.test.ts`, `mcp-team-crud.test.ts` for building a context and calling the registered handler). Cover: success, missing scope, and a caller without access to the resource.
2. **Pick the scope** from `ALL_MCP_CAPABILITIES` in `src/constants/agent-capabilities.ts` (`calendar.readonly|events`, `rooms.reservation`, `tasks.*`, `projects.*`, `teams.*`). `*.delete` is never implied by write/manage. Add a new scope only with a matching entry there and a note in the domain doc.
3. **Register** in the module for the area under `src/mcp/tools/` (one module per area; new areas get their own file, wired in `src/mcp/tools/index.ts`). Keep files under 300 lines (`docs/guardrails.md`).
   ```ts
   server.registerTool("get_thing", { description: "...", inputSchema: getThingSchema }, async (args) => {
     const scopeErr = verifyScope(ctx, "projects.readonly"); // returns an isError result
     if (scopeErr) return scopeErr;
     // or, inside try: ctx.assertScope("projects.manage") and let formatToolError map the throw
     ...
   });
   ```
   Use the style of the sibling tools in that file. Helpers: `src/mcp/tools/auth-helpers.ts` (`verifyScope`, `resolveTeamAndVerifyAccess`, `resolveProject`, `formatToolSuccess`, `formatToolError`). Schemas live in `src/mcp/schemas/`.
4. **Authorize the resource too.** Scope proves the agent may use the capability; it does not prove the user may touch that team/project/task. Call the access helper before reading or mutating.
5. **Go through services.** Tools must not import `@/db*` or `drizzle-orm` (ESLint layer rule, `eslint/layer-rules.mjs`). Add or reuse a function in `src/services/<domain>/`. Identity comes only from `ctx`; never accept a user id argument.
6. **Error messages state the fix** (what scope or access is missing).

## Guardrails that will fail if you skip something

- `bun test tests/structure/mcp-tool-scope.test.ts`: the first statement of every handler must be `verifyScope`, `ctx.assertScope` or `enforceToolScope`; tool names must be unique string literals.
- `bun run lint` (layers, max-lines) and `bun run typecheck`.
- `bun run test:mcp` (needs DB env, see `AGENTS.md`): loads every tool and runs smoke calls; update `scripts/test-mcp-tools.ts` if the tool should be exercised.
- Functional tests call the tool through `mcpTools()` from `tests/test-utils/mcp-client.ts` (MCP `Client` over `InMemoryTransport`), not the private `_registeredTools` handlers.
- Security-relevant fix: also add `tests/security/issue-<N>-<slug>.test.ts`.

## Finish

Update `docs/domains/agent-mcp.md` (tool/scope tables, gotchas) and the domain doc of the area. CI warns via doc-drift if you forget.
