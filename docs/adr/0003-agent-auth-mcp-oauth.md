# 0003. Agent authentication: MCP OAuth 2.1 and Agent Auth with server-enforced capability scopes

- Status: Accepted (amended 2026-11-10 by #99)
- Date: 2026-11-05

## Context

Agents (Codex, Claude, Cursor) act on a user's behalf across calendars, teams and tasks. Static API keys were rejected: they are not user-bound, not revocable per client and not scoped. The server needs zero-config discovery (RFC 9728 protected-resource metadata, authorization-server metadata), support for public clients that cannot be pre-provisioned (dynamic client registration, CIMD), and granular, user-editable, revocable permissions enforced server-side. Issue #36 asked to integrate `@better-auth/agent-auth`, replace bespoke consent handling, add a revocation UI and enforce scopes per tool. Issue #99 then found: the MCP route replaced token scopes with the latest consent (per-token downscoping ignored, scope edits broadened live tokens); consent preselected all non-destructive scopes; consent showed a raw `client_id` although unauthenticated registration lets anyone choose a name; revoked agents kept active grants and the `agent.status` check was dead (`getAgentSession` does not return status).

## Decision

1. One endpoint, two protocols: Agent Auth (`auth.api.getAgentSession`) is tried first when `Authorization` is present, then MCP OAuth 2.1 (`requireMcpAuth`).
2. The authorization server is better-auth `mcp()` (on `@better-auth/oauth-provider`) with dynamic client registration including unauthenticated registration, `cimd()` profile `mcp-2026-07-28` and `jwt()`. Scopes are OIDC basics plus 12 capability scopes.
3. Capabilities live in `src/constants/agent-capabilities.ts`; `isScopeSatisfied` defines hierarchy and fails closed; destructive `*.delete` scopes are always explicit; every tool checks its scope.
4. The native OAuth tables are the single source of truth (`oauth_consent` per user and client). `syncOAuthConsentsToAgents` stays a no-op. Users customize and revoke through `/consent` and account settings, which call `/api/agents/scopes` and `/api/agents/revoke`.
5. (#99) Effective scopes are the token scopes intersected with current consent (`resolveTokenScopes`); a missing consent row means revoked (401, RFC 6750 `invalid_token`); agent sessions require `agent.status = active` read from the DB; revoking cascades to `agent_capability_grant` and is scoped by user; consent preselects only requested known scopes and labels clients Unverified.
6. Pin `@better-auth/*` for CI stability.

## Consequences

- Standard discovery works with MCP clients; users see and edit per-client capabilities; consent edits narrow but never widen live tokens; revocation is immediate.
- Unauthenticated registration means client names are untrusted (mitigated only by the Unverified badge).
- The capability list is duplicated in `src/lib/auth.ts` (`agentAuth.capabilities`); two scope-error styles coexist (`verifyScope` returns, `assertScope` throws); `enforceToolScope` is unused.
- Consent persistence is a two-step client flow (`oauth2.consent`, then `/api/agents/scopes`).
- Agent Auth failures silently fall back to the OAuth path.
- `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` must agree for the `resource` audience.

## References

Issues #36, #99, #59. PRs #43 (`ff21f98`), #103 (`c81d0d9`), #60 (`80fbe0d`). Commits `cd86621`, `31e9849`, `12052a1`, `c26a197`, `17bb713`, `efed4c9`, `d4deaed`, `ca4d6e4`, `ec49b9e`, `4a11644`, `7cddcd8`, `e503eda`. Tests: `tests/api/mcp-agent-auth.test.ts`, `tests/security/issue-99-mcp-agent-auth.test.ts`, `tests/services/agent-scopes.test.ts`, `tests/api/agent-sync-routes.test.ts`, `tests/ui/consent-ui.test.tsx`. Domain doc: `docs/domains/agent-mcp.md`. Background (may be stale): `docs/presentations/mcp-deep-dive.md`.
