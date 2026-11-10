# Auth

Code paths: `src/lib/auth.ts` `src/lib/auth-client.ts` `src/lib/auth/**` `src/lib/validations/user.ts` `src/proxy.ts` `src/app/api/auth/**` `src/app/.well-known/**` `src/app/auth/**` `src/app/sign-in/**` `src/app/(auth)/layout.tsx` `src/app/(auth)/account/**` `src/actions/auth-helper.ts` `src/services/api-utils.ts` `src/components/auth/**` `src/components/auth-provider.tsx` `src/components/settings/account-settings-view.tsx` `src/components/settings/connected-accounts-card.tsx` `next.config.ts` `src/db/schema.ts`

## Purpose

Human sign-in (Google only, better-auth), sessions, account linking and deletion, plus the request-level guards: `src/proxy.ts`, the `(auth)` layout, REST `resolveUserId` and Server Action `resolveActionUserId`. The same better-auth instance is the authorization server for MCP OAuth and Agent Auth (see `agent-mcp.md`).

## Entry points

- Server config: `src/lib/auth.ts` (better-auth 1.7.16). Client: `src/lib/auth-client.ts`. Catch-all: `src/app/api/auth/[...all]/route.ts`.
- Proxy: `src/proxy.ts` (`PROTECTED_API_PREFIXES`, page matcher). Real page check: `src/app/(auth)/layout.tsx` (`auth.api.getSession` -> redirect to `/auth/sign-in`).
- Identity helpers: `resolveUserId(req, explicitId?)` in `src/services/api-utils.ts` (REST); `resolveActionUserId()` and `getSessionUserId` in `src/actions/auth-helper.ts` (throws `Unauthorized: Active user session required`); MCP uses `createMcpToolContext` (see `agent-mcp.md`).
- Pages: `src/app/auth/sign-in/page.tsx`, `src/app/auth/sign-out/page.tsx`, legacy `src/app/sign-in/page.tsx`; `/auth/sign-up` redirects to `/auth/sign-in` in `next.config.ts`.
- Settings: `src/app/(auth)/account/settings/page.tsx` -> `src/components/settings/account-settings-view.tsx`. Name validation `userNameSchema` in `src/lib/validations/user.ts`, enforced in `databaseHooks`.
- Security headers: `next.config.ts` (X-Frame-Options, HSTS, nosniff, Referrer-Policy, Permissions-Policy).

## Data

`user` (email unique; `timezone`; global `role` default `member`), `session` (token unique), `account` (provider tokens incl. Google `accessToken`/`refreshToken`), `verification`, `jwks`. OAuth and agent tables are listed in `agent-mcp.md`. `apikey` is unused. There is no 2FA table.

## Invariants

1. Identity comes only from a verified session (cookie or bearer session token), a verified MCP JWT, or an active Agent Auth session. Never from a body, query or header id; the sole exception is `x-user-id` under `NODE_ENV=test` in `resolveUserId`.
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
- `@better-auth/cli` is patched (`patches/`); `bun run db:auth-generate` writes into `src/db/schema.ts` and would clobber the hand-maintained schema. No `drizzle/` migrations directory exists; use `bun run db:push`.
- Plugin block in `src/lib/auth.ts`: `jwt()`, `bearer()`, `mcp(...)`, `cimd(...)`, `agentAuth(...)`; `@better-auth/*` versions are pinned.
- `BETTER_AUTH_URL` vs `NEXT_PUBLIC_APP_URL` mismatch breaks MCP audience (see `agent-mcp.md`).

## Covering tests

- `tests/api/proxy.test.ts`, `tests/security/issue-96-proxy-routes.test.ts`, `tests/lib/auth-config.test.ts`
- `tests/actions/anonymous-actions.test.ts`, `tests/actions/server-actions.test.ts`, `tests/actions/booking-access.test.ts`
- `tests/ui/sessions-card.test.tsx`, `tests/ui/sign-out.test.ts`, `tests/ui/consent-ui.test.tsx`, `tests/ui/account-settings.test.tsx`
- Route auth: `tests/api/routes.test.ts`, `tests/api/teams.test.ts`, `tests/api/tasks.test.ts`, `tests/api/projects.test.ts`
- Helper: `tests/test-utils/mock-session.ts` (stubs `resolveActionUserId`)

## Related ADRs

- `docs/adr/0001-auth-hardening.md`, `docs/adr/0002-proxy-session-verification.md`, `docs/adr/0003-agent-auth-mcp-oauth.md`
- `docs/adr/0004-google-only-sign-in.md`, `docs/adr/0005-account-linking-invited-users.md`
