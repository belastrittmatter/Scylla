---
name: add-authorized-api-route
description: Editing src/app/api/**/route.ts or src/actions/** to add or change a REST route or Server Action that needs authentication and resource authorization, with the matching tests.
---

# Add an authorized API route

Read the domain doc under `docs/domains/` for the area, and `docs/domains/auth.md` for the identity model.

## Steps

1. **Failing test first** in `tests/api/<area>.test.ts` (integration, needs Postgres; see `tests/api/projects.test.ts`): import the handlers directly, seed with `seedDatabase()`, send requests with the test-only `x-user-id` header (works only when `NODE_ENV=test`). Cover 401 (no identity), 403 (authenticated, not a member/owner), 404 and the happy path.
2. **Authenticate first** in every exported handler (GET/POST/PATCH/DELETE):
   ```ts
   const userId = await resolveUserId(req); // @/services/api-utils
   if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
   ```
   Session-only routes may use `auth.api.getSession({ headers })`. Server Actions use `resolveActionUserId()` from `src/actions/auth-helper.ts`. Never read a user id from the body, query or a client header.
3. **Authorize the resource** before acting (team membership/role, ownership, project/task permissions); `resolveUserId` only proves who the caller is. Several service methods do not check the caller (see the domain doc), so check in the route.
4. **Keep the route thin and layered**: parse and validate (Zod in `src/services/api-schemas.ts`), authorize, call `src/services/<domain>/`. No `@/db*` or `drizzle-orm` imports in routes (`eslint/layer-rules.mjs`). Error bodies say how to fix the request.
5. **Proxy**: `src/proxy.ts` blocks anonymous requests for prefixes in `PROTECTED_API_PREFIXES`. A new top-level `/api/<prefix>` that needs a session must be added there; still keep the handler-level check (defence in depth, and the structure test requires it).
6. **Public routes are exceptions**: only if anonymous access is intended, add `"<file>#<METHOD>"` to `PUBLIC_ROUTES` in `tests/structure/route-auth.test.ts` with a justification comment. Stale entries fail the test.

## Guardrails

- `bun test tests/structure/route-auth.test.ts`: every exported handler must call `resolveUserId`, `resolveActionUserId`, `auth.api.getSession`, `auth.api.getAgentSession` or `requireMcpAuth` as a top-level statement of the handler (or a same-file helper), awaited.
- `bun test tests/api/<area>.test.ts tests/api/proxy.test.ts`, `bun run lint`, `bun run typecheck`.
- Security regressions (cross-user access, missing check) get `tests/security/issue-<N>-<slug>.test.ts`.

## Finish

Update the domain doc (entry points, authorization model, gotchas). CI warns via doc-drift if you forget.
