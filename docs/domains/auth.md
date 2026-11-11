# Auth

Code paths: `src/lib/auth.ts` `src/lib/auth-client.ts` `src/lib/auth/**` `src/lib/validations/user.ts` `src/proxy.ts` `src/app/api/auth/**` `src/app/.well-known/**` `src/app/auth/**` `src/app/sign-in/**` `src/app/(auth)/layout.tsx` `src/app/(auth)/account/**` `src/actions/auth-helper.ts` `src/services/api-utils.ts` `src/components/auth/**` `src/components/auth-provider.tsx` `src/components/settings/account-settings-view.tsx` `src/components/settings/connected-accounts-card.tsx` `next.config.ts` `src/db/schema/auth.ts`

## Purpose

Human sign-in (Google only, better-auth), sessions, account linking and deletion, plus the request-level guards: `src/proxy.ts`, the `(auth)` layout, REST `resolveUserId` and Server Action `resolveActionUserId`. The same better-auth instance is the authorization server for MCP OAuth and Agent Auth (see `agent-mcp.md`).

## Entry points

- `src/lib/auth.ts` (better-auth server config) and `src/proxy.ts` (`PROTECTED_API_PREFIXES`).
- Identity helpers: `resolveUserId` in `src/services/api-utils.ts` (REST), `resolveActionUserId` in `src/actions/auth-helper.ts`.
- Tests to start from: `tests/api/proxy.test.ts`, `tests/lib/auth-config.test.ts`; helper `tests/test-utils/mock-session.ts`.

## Data

Schema: `src/db/schema/auth.ts` (`user`, `session`, `account`, `verification`). OAuth and agent tables: see `agent-mcp.md`. Not obvious from it: `account` holds the Google `accessToken`/`refreshToken`; `user.role` is global, not a team role; there is no 2FA table.

## Invariants

1. Identity comes only from a verified session (cookie or bearer session token), a verified MCP JWT, or an active Agent Auth session. Never from a body, query or header id; the sole exceptions are the `x-user-id` header and a non-`"me"` explicit id in `resolveUserId`, both only under `NODE_ENV=test` without a session.
2. Every Server Action calls `resolveActionUserId()` first and fails closed.
3. Every protected route handler verifies the session itself. The proxy is defence in depth, not the authority.
4. Google is the only sign-in method; email/password stays disabled while `account.accountLinking.requireLocalEmailVerified` is `false` (account-takeover guard; `tests/lib/auth-config.test.ts` checks both).
5. Google data is accessed through the user's own `account` row; sign-in requests `calendar.events`, `calendar.readonly` and the Admin Directory rooms scope with offline access and forced consent.
6. `/sign-in` must redirect to `/auth/sign-in` preserving the query string (it carries the signed OAuth continuation).
7. `session.cookieCache` (maxAge 300s) is on, so session revocation takes up to 5 minutes to take effect.

## Authorization model

- Pages: `src/proxy.ts` checks only that a session cookie EXISTS (UX redirect to `/auth/sign-in?callbackUrl=`); the `(auth)` layout verifies.
- Protected APIs (`/api/calendar`, `/api/rooms`, `/api/users`, `/api/slots`, `/api/event-types`, `/api/tasks`, `/api/projects`, `/api/teams`, `/api/bookings`): no cookie and no `Authorization` -> 401; otherwise the proxy always calls `auth.api.getSession` and 401s on no user or error.
- Not behind the proxy (handlers decide): `/api/auth/*`, `/api/mcp`, `/api/agents/*`, `/api/meeting-invites/*`, `/.well-known/*`, `/consent`, `/book/*`.
- Signed-in users on `/`, `/auth/sign-in`, `/auth/sign-up`, `/sign-in` are redirected to `/calendar` only after the session verifies (expired cookies do not loop).
- Roles beyond identity are team-based (`team.md`); `user.role` is only used for room sync.

## Gotchas

- Known issue (unfixed): `resolveUserId` still honours the test-only `x-user-id` header/explicit id when `NODE_ENV === "test"`; flagged in #99, not removed.
- Known issue (unfixed): Google client id/secret fall back to `"dummy-client-id"`/`"dummy-client-secret"` when unset, hiding misconfiguration.
- Known issue (unfixed): `/api/agents/*` routes call `getSession` twice (Next `headers()` and `req.headers`).
- 2FA is NOT active: the vendored UI has client-side 2FA scaffolding (`src/lib/auth/two-factor-methods.ts`, `use-sign-in-continuation.ts`) but the server has no `twoFactor()` plugin and sign-in is Google-only. Do not assume it exists; likewise no `apiKey`/`passkey` plugin.
- Two auth UI libraries coexist: `@daveyplate/better-auth-ui` (settings, `SessionsCard`) and a vendored shadcn copy in `src/components/auth/*`; sign-up, reset/forgot password and verify-email components there are unreachable.
- `auth-client.ts` must keep default fetch plugins; the consent page uses its own client with them disabled (see `agent-mcp.md`).
- `@better-auth/cli` is patched (`patches/`). `bun run db:auth-generate` writes to the gitignored `.better-auth/schema.generated.ts`, never into the schema: merge any needed changes into `src/db/schema/auth*.ts` by hand. The committed auth tables are "generated + hand edits" (`user.timezone`/`user.role`, vestigial `apikey`, no agent* relations), so never copy the generated file wholesale. The CLI currently crashes with `ERR_PACKAGE_PATH_NOT_EXPORTED: './utils'` (`@better-auth/core/utils`); the patch needs one more hunk mapping it to `@better-auth/core/utils/string` (follow-up). No `drizzle/` migrations directory exists; use `bun run db:push`.
- Plugin block in `src/lib/auth.ts`: `jwt()`, `bearer()`, `mcp(...)`, `cimd(...)`, `agentAuth(...)`; `@better-auth/*` versions are pinned.
- `BETTER_AUTH_URL` vs `NEXT_PUBLIC_APP_URL` mismatch breaks MCP audience (see `agent-mcp.md`).

## Related ADRs

- `docs/adr/0001-auth-hardening.md`, `docs/adr/0002-proxy-session-verification.md`, `docs/adr/0003-agent-auth-mcp-oauth.md`
- `docs/adr/0004-google-only-sign-in.md`, `docs/adr/0005-account-linking-invited-users.md`
