# Agent and MCP

Code paths: `src/mcp/**` `src/app/api/mcp/**` `src/app/api/agents/**` `src/app/.well-known/**` `src/services/agent/**` `src/constants/agent-capabilities.ts` `src/db/schema/auth-oauth.ts` `src/db/schema/auth-agent.ts`

## Purpose

Exposes scheduling, rooms, teams, projects and tasks to AI agents (Codex, Claude, Cursor) over MCP (Streamable HTTP, stateless) at `/api/mcp`. Every call runs on behalf of one Scylla user and is gated twice: a capability scope per tool, then the same domain authorization REST and Server Actions use.

## Entry points

- `src/app/api/mcp/route.ts` (`createCalendarMcpServer`: a fresh stateless server per request).
- `src/mcp/context.ts` (`createMcpToolContext`, scope algebra) and `src/mcp/tools/index.ts` (registry; helpers in `tools/auth-helpers.ts`).
- Scope catalogue (single source for ids): `src/constants/agent-capabilities.ts`. Tests to start from: `tests/api/mcp-tools.test.ts`, `tests/api/mcp-agent-auth.test.ts`.

## Data

Schema: `src/db/schema/auth-oauth.ts`, `src/db/schema/auth-agent.ts`. MCP OAuth tables come from better-auth's `mcp()` plugin (`oauth_*`, `jwks`); Agent Auth tables are `agent_host`, `agent`, `agent_capability_grant`, `approval_request`. Not obvious from it:

- `oauth_consent` (user + client + scopes) is the source of truth for per-client capabilities.
- `agent.user_id` is nullable. `apikey` is unused (no apiKey plugin).

## Invariants

1. Every tool handler checks a capability scope before doing work (`verifyScope` or `ctx.assertScope`). Empty or undefined scopes grant nothing. Tool identity comes only from the verified token/agent session; tools never accept a caller-chosen user.
2. Scopes (12): `calendar.readonly`, `calendar.events`, `rooms.reservation`, `tasks.readonly|write|delete`, `projects.readonly|manage|delete`, `teams.readonly|manage|delete`. Implications: `calendar.events` -> `calendar.readonly`; write/manage/delete -> readonly. `*.delete` is never implied by write, manage, or a bare domain scope; `*`/`all` grant everything.
3. Effective OAuth scopes = token scopes intersected with current `oauth_consent` (`resolveTokenScopes`): consent edits can narrow live tokens, never widen them. A token with no scopes gets none. A token without `sub` or client id (`azp`/`clientId`/`client_id`) is rejected with 401 (`authorizeMcpOAuthClaims` in the route). No consent row means revoked: 401 with `WWW-Authenticate: Bearer error="invalid_token"` and `resource_metadata` (`createRevokedTokenResponse`).
4. Agent Auth sessions count only when the `agent` row is `active` (`isAgentActive`; `getAgentSession` does not expose status) and only `active` grants count. A session without a user (`agent.user_id` null, non-delegated mode) is rejected with 401; tools never run as the agent id.
5. Google calls use the caller's Google account, or the stored booking organizer's. When the organizer has none, `getAccessToken(undefined)` falls back to server credentials (known issue, see `booking.md`).
6. Tool domain checks are the same rules as REST/actions: `TeamService`, `TaskService`, `BookingService.canModify`, `UserService.areTeammates`.
7. `/api/agents/scopes` keeps only ids in `ALL_MCP_CAPABILITIES`.
8. Request auth order: if `Authorization` is present, try Agent Auth (`auth.api.getAgentSession`), and on no session or error fall through to MCP OAuth 2.1 (`requireMcpAuth`).

## Authorization model

- Scope check styles: `verifyScope(ctx, scope)` RETURNS an `isError` result (older modules: user, rooms, agenda, schedule, booking, invite, task query/write/board/time, `list_teams`, `list_projects`, `create_project`); `ctx.assertScope(scope)` THROWS `InsufficientScopeError`, caught by `formatToolError` (CRUD modules). `enforceToolScope` is an unused alias of `assertScope`. A tool counts as authorized if it uses any of the three.
- Agent management endpoints (`/api/agents/*`) use the session cookie only; revoke is scoped by `agent.user_id`.
- Per-tool scopes and checks: the "Authorization model" of each domain doc.

## How it works

- Discovery (RFC 9728): an unauthenticated request gets 401 with `WWW-Authenticate: Bearer resource_metadata=...`; the client then reads `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-authorization-server`. Clients self-register (unauthenticated DCR allowed) or present a CIMD document (profile `mcp-2026-07-28`).
- Flow: client runs OAuth 2.1 + PKCE -> better-auth redirects to `/auth/sign-in` (via legacy `/sign-in`, which must preserve the signed query) -> `/consent` -> `useConsentForm` calls `oauth2.consent` then `POST /api/agents/scopes` to persist the exact selection -> token carries scopes -> `/api/mcp` maps `claims.sub` to the user and intersects with consent.
- Consent UI: nothing preselected except requested known capabilities; clients show an Unverified badge (unauthenticated registration lets anyone pick a name).
- `resolve_user`: tiers are database users and the Google directory, restricted to the caller's teammates (`UserService.searchTeammates`; fails closed without a caller id); a full email passes through. `find_common_meeting_slots` and `book_meeting` resolve non-email attendees the same way.
- MCP Apps UI (SEP-1865): three `ui://` resources (`text/html;profile=mcp-app`), React views in `src/components/mcp-ui/` bundled into the committed `src/utils/mcp-ui-bundle.json` (ADR 0006); `mcp-ui-builder.ts` serves the bundle in production and recompiles in dev. Data is pre-seeded in `window.__MCP_DATA__`.

## Gotchas

- Resource URL: `getMcpResourceUrl()` / `getAuthBaseUrl()` in `src/lib/mcp-resource.ts` feed both `mcp({resource})` in `src/lib/auth.ts` and `requireMcpAuth`/`resource_metadata` in the route. `BETTER_AUTH_URL` wins; `NEXT_PUBLIC_APP_URL` is the fallback.
- Known issue (unfixed): the capability list is duplicated: `src/constants/agent-capabilities.ts` and the hand-written `agentAuth({capabilities})` in `src/lib/auth.ts`.
- `/api/agents/*` 500 responses log the error and return a generic message. Known issue (unfixed): `updateMcpClientScopes` swallows errors when overwriting `oauth_access_token.scopes`.
- Known issue (unfixed): `src/mcp/instructions.ts` and `src/mcp/prompts.ts` reference the non-existent tool `list_team_members` (see `team.md`).
- `ctx.userId` is undefined only when `createCalendarMcpServer` is called directly without a user (tests, `scripts/test-mcp-tools.ts`); the route rejects user-less tokens and sessions.
- OAuth clients get a synthetic `agentId` (`agent_<clientId>`) that is not necessarily an `agent` row; `updateMcpClientScopes` stores a marker scope `agent:customized` that `resolveEffectiveScopes` filters out.
- Two functions are named `resolveUserId`: `src/mcp/tools/auth-helpers.ts` (nickname/email -> user id) and `src/services/api-utils.ts` (REST session user).
- `/api/mcp`, `/api/agents/*` and `/.well-known/*` are not in the proxy's `PROTECTED_API_PREFIXES`; auth is entirely in the handlers.
- Consent must use the dedicated `createAuthClient({ disableDefaultFetchPlugins: true, plugins: [oauthProviderClient()] })` in `use-consent-form.ts`; hand-rolled `fetch` loses the signed `oauth_query` ("missing oauth query"). The global `authClient` must keep its default fetch plugins.
- After editing `src/components/mcp-ui/**` run `bun run build:mcp-ui` and commit `src/utils/mcp-ui-bundle.json`; otherwise production serves the old UI. `bun run build` also rewrites it (revert the drift).
- `reschedule_meeting`/`cancel_meeting` (annotated `destructiveHint`) on an event id with no Scylla booking row edit the raw Google event (`tools/booking-unmanaged.ts`): caller's own `primary` calendar and token only, event fetched first, organizer (`organizer.self`) only, start < end, no room/capacity/booking checks; the result says Scylla does not manage it. Errors say what was attempted, why (with HTTP status + Google's short reason, never the body) and what to do next.
- Tests and `scripts/test-mcp-tools.ts` read the SDK's private `_registeredTools`. `schedule-tools.ts` still imports `@/db` directly (layer-rule debt, in `LAYER_ALLOWLIST`). Other tools go through services; `booking-tools.ts` calls `BookingService` (see `booking.md`).

## Related ADRs

- `docs/adr/0003-agent-auth-mcp-oauth.md`, `docs/adr/0006-prebuilt-mcp-ui-bundle.md`, `docs/adr/0001-auth-hardening.md`
- Presentation (may be stale): `docs/presentations/mcp-deep-dive.md`
