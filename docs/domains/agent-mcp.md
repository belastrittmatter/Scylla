# Agent and MCP

Code paths: `src/mcp/**` `src/app/api/mcp/**` `src/app/api/agents/**` `src/app/.well-known/**` `src/services/agent/**` `src/constants/agent-capabilities.ts` `src/app/consent/**` `src/components/consent/**` `src/components/settings/agent-*.tsx` `src/components/mcp-ui/**` `src/utils/mcp-ui-builder.ts` `src/utils/mcp-ui-bundle.json` `src/utils/mcp-markdown-builder.ts` `scripts/bundle-mcp-ui.ts` `scripts/test-mcp-tools.ts` `src/lib/auth.ts`

## Purpose

Exposes scheduling, rooms, teams, projects and tasks to AI agents (Codex, Claude, Cursor) over MCP (Streamable HTTP, stateless) at `/api/mcp`. Every call runs on behalf of one Scylla user and is gated twice: a capability scope per tool, then the same domain authorization REST and Server Actions use.

## Entry points

- Endpoint: `src/app/api/mcp/route.ts`. `createCalendarMcpServer(authInfo)` builds a new `McpServer` per request (`createMcpHandler`, stateless); tests and `scripts/test-mcp-tools.ts` reuse it.
- Context: `src/mcp/context.ts` `createMcpToolContext(userId, scopes, agentId)` gives `hasScope`, `assertScope`, memoised `getAccessToken` (caller's own Google account), `getCurrentUser`. Scope algebra: `isScopeSatisfied`.
- Registry: `src/mcp/tools/index.ts` `registerAllMcpTools` (11 modules, 33 tools, 3 `ui://` resources, 3 prompts in `src/mcp/prompts.ts`). Server text: `src/mcp/instructions.ts`. Schemas: `src/mcp/schemas.ts`, `src/mcp/schemas/crud-schemas.ts`. Types: `src/mcp/types.ts`.
- Tool modules (`src/mcp/tools/`): `user-tools` (`resolve_user`), `rooms-tools`, `agenda-tools`, `schedule-tools`, `booking-tools`, `invite-tools`, `task-tools`, `task-crud-tools`, `project-crud-tools`, `team-crud-tools`, `team-member-tools`. Domain behaviour lives in the matching domain doc.
- Tool helpers: `src/mcp/tools/auth-helpers.ts` (`resolveTeamAndVerifyAccess`, `resolveUserId`, `resolveProject`, `InsufficientScopeError`, `enforceToolScope`, `verifyScope`, `formatToolSuccess`, `formatToolError`).
- Agent management (session-cookie users): `src/app/api/agents/route.ts` (list), `revoke/route.ts`, `scopes/route.ts`, `sync/route.ts` (no-op). Services: `src/services/agent/` (`agent-scopes.ts`, `mcp-client-service.ts`, `mcp-scope-service.ts`, `agent-revoke.ts`, `agent-sync.ts`).
- Scope catalogue (single source for ids): `src/constants/agent-capabilities.ts` (`ALL_MCP_CAPABILITIES`).
- Discovery: `src/app/.well-known/[...all]/route.ts`, `src/app/.well-known/agent-configuration/route.ts`. Consent UI: `src/app/consent/page.tsx`, `src/components/consent/`.
- MCP Apps UI: `src/components/mcp-ui/`, `src/utils/mcp-ui-builder.ts`, committed `src/utils/mcp-ui-bundle.json`, generator `scripts/bundle-mcp-ui.ts`.

## Data

- MCP OAuth (better-auth `mcp()` plugin): `jwks`, `oauth_client`, `oauth_resource`, `oauth_client_resource`, `oauth_refresh_token`, `oauth_access_token`, `oauth_consent` (user + client + scopes: source of truth for per-client capabilities), `oauth_client_assertion`.
- Agent Auth: `agent_host`, `agent` (`status`, `mode`, nullable `user_id`), `agent_capability_grant`, `approval_request`.
- Reads `account` (Google tokens) and `user`. `apikey` is unused (no apiKey plugin).

## Invariants

1. Every tool handler checks a capability scope before doing work (`verifyScope` or `ctx.assertScope`). Empty or undefined scopes grant nothing. Tool identity comes only from the verified token/agent session; tools never accept a caller-chosen user.
2. Scopes (12): `calendar.readonly`, `calendar.events`, `rooms.reservation`, `tasks.readonly|write|delete`, `projects.readonly|manage|delete`, `teams.readonly|manage|delete`. Implications: `calendar.events` -> `calendar.readonly`; write/manage/delete -> readonly. `*.delete` is never implied by write, manage, or a bare domain scope; `*`/`all` grant everything.
3. Effective OAuth scopes = token scopes intersected with current `oauth_consent` (`resolveTokenScopes`): consent edits can narrow live tokens, never widen them. No consent row means revoked: 401 with `WWW-Authenticate: Bearer error="invalid_token"` and `resource_metadata` (`createRevokedTokenResponse`).
4. Agent Auth sessions count only when the `agent` row is `active` (`isAgentActive`; `getAgentSession` does not expose status) and only `active` grants count.
5. Google calls use the caller's (or the stored booking organizer's) Google account, never server credentials (mock mode excepted).
6. Tool domain checks are the same rules as REST/actions: `TeamService`, `TaskService`, `BookingService.canModify`, `UserService.areTeammates`.
7. `/api/agents/scopes` keeps only ids in `ALL_MCP_CAPABILITIES`.
8. Request auth order: if `Authorization` is present, try Agent Auth (`auth.api.getAgentSession`), and on no session or error fall through to MCP OAuth 2.1 (`requireMcpAuth`).

## Authorization model

- Scope check styles: `verifyScope(ctx, scope)` RETURNS an `isError` result (older modules: user, rooms, agenda, schedule, booking, invite, task-tools); `ctx.assertScope(scope)` THROWS `InsufficientScopeError`, caught by `formatToolError` (CRUD modules). `enforceToolScope` is an unused alias of `assertScope`. A tool counts as authorized if it uses any of the three.
- Domain checks inside tools: `resolveTeamAndVerifyAccess(teamIdOrSlug, userId, role?)`, `resolveProject`, `BookingService.canModify`, `UserService.areTeammates`, actor-taking `TaskService`/`TeamService` methods.
- Agent management endpoints (`/api/agents/*`) use the session cookie only; revoke is scoped by `agent.user_id`.
- Per-tool scope and check: see the "Authorization model" of `booking.md`, `meeting-invite.md`, `team.md`, `task.md`, `project.md`, `calendar-google-sync.md`.

## How it works

- Transport: Streamable HTTP, `POST /api/mcp`; no session state, a fresh server per request.
- Discovery (RFC 9728): unauthenticated request -> 401 with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/api/mcp"` -> client reads the protected-resource metadata, then `/.well-known/oauth-authorization-server` for the authorize/token/JWKS endpoints. Clients self-register (dynamic client registration, unauthenticated allowed) or present a CIMD document (profile `mcp-2026-07-28`).
- Flow: client runs OAuth 2.1 + PKCE -> better-auth redirects to `/auth/sign-in` (via legacy `/sign-in`, which must preserve the signed query) -> `/consent` -> `useConsentForm` calls `oauth2.consent` then `POST /api/agents/scopes` to persist the exact selection -> token carries scopes -> `/api/mcp` maps `claims.sub` to the user and intersects with consent.
- Consent UI: nothing preselected except requested known capabilities; clients show an Unverified badge (unauthenticated registration lets anyone pick a name).
- `resolve_user`: tiers are database users and the Google directory, restricted to the caller's teammates (`UserService.searchTeammates`; fails closed without a caller id); a full email passes through. `find_common_meeting_slots` and `book_meeting` resolve non-email attendees the same way.
- MCP Apps UI (SEP-1865): `ui://calendar/agenda`, `ui://calendar/schedule-comparison`, `ui://tasks/kanban-board`, `text/html;profile=mcp-app`. Views are React apps in `src/components/mcp-ui/`, bundled by `scripts/bundle-mcp-ui.ts` into `src/utils/mcp-ui-bundle.json`; `mcp-ui-builder.ts` serves the bundle in production (or without Bun) and recompiles in dev. Handshake `ui/initialize` with protocolVersion `2026-01-26`; data pre-seeded in `window.__MCP_DATA__`.
- Client setup (Codex `.codex/config.toml`): `[mcp_servers.scylla_calendar]` with `url = "http://localhost:3000/api/mcp"`.
- Smoke test: `bun run test:mcp` (`scripts/test-mcp-tools.ts`) lists tools and calls `list_meeting_rooms` and `resolve_user`.

## Gotchas

- Known issue (unfixed): `BETTER_AUTH_URL` (`mcp({resource})` in `src/lib/auth.ts`) and `NEXT_PUBLIC_APP_URL` (`requireMcpAuth` and `resource_metadata` in the route) must match, or audience/metadata mismatch.
- Known issue (unfixed): the capability list is duplicated: `src/constants/agent-capabilities.ts` and the hand-written `agentAuth({capabilities})` in `src/lib/auth.ts`.
- Known issue (unfixed): `/api/agents/*` 500 responses echo `err.message` (against the generic-500 rule); `updateMcpClientScopes` swallows errors when overwriting `oauth_access_token.scopes`.
- Known issue (unfixed): `src/mcp/instructions.ts` and `src/mcp/prompts.ts` reference the non-existent tool `list_team_members` (see `team.md`).
- `ctx.userId` can be undefined (Agent Auth session without a user, `mode` not delegated); most tools then fail on membership checks, but `list_event_types` leaks (see `booking.md`).
- OAuth clients get a synthetic `agentId` (`agent_<clientId>`) that is not necessarily an `agent` row; `updateMcpClientScopes` stores a marker scope `agent:customized` that `resolveEffectiveScopes` filters out.
- Two functions are named `resolveUserId`: `src/mcp/tools/auth-helpers.ts` (nickname/email -> user id) and `src/services/api-utils.ts` (REST session user).
- `/api/mcp`, `/api/agents/*` and `/.well-known/*` are not in the proxy's `PROTECTED_API_PREFIXES`; auth is entirely in the handlers.
- Consent must use the dedicated `createAuthClient({ disableDefaultFetchPlugins: true, plugins: [oauthProviderClient()] })` in `use-consent-form.ts`; hand-rolled `fetch` loses the signed `oauth_query` ("missing oauth query"). The global `authClient` must keep its default fetch plugins.
- After editing `src/components/mcp-ui/**` run `bun run build:mcp-ui` and commit `src/utils/mcp-ui-bundle.json`; otherwise production serves the old UI. `bun run build` also rewrites it (revert the drift).
- Tests and `scripts/test-mcp-tools.ts` read the SDK's private `_registeredTools`. `task-tools.ts` (about 1,000 lines) and `booking-tools.ts` import `@/db` directly (layer-rule debt).

## Covering tests

- `tests/api/mcp-agent-auth.test.ts`, `tests/security/issue-99-mcp-agent-auth.test.ts`, `tests/services/agent-scopes.test.ts`, `tests/services/agent-sync.test.ts`, `tests/api/agent-sync-routes.test.ts`
- `tests/api/mcp-tools.test.ts`, `tests/api/mcp-prompts.test.ts`, `tests/api/mcp-team-crud.test.ts`, `tests/api/mcp-project-crud.test.ts`, `tests/api/mcp-task-crud.test.ts`
- `tests/security/issue-99-mcp-roles.test.ts`, `tests/security/issue-99-team-task-mcp.test.ts`
- `tests/ui/consent-ui.test.tsx`, `tests/ui/mcp-ui.test.ts`, `tests/utils/mcp-task-mapping.test.ts`
- Smoke: `bun run test:mcp`

## Related ADRs

- `docs/adr/0003-agent-auth-mcp-oauth.md`, `docs/adr/0006-prebuilt-mcp-ui-bundle.md`, `docs/adr/0001-auth-hardening.md`
- Presentation (may be stale): `docs/presentations/mcp-deep-dive.md`
