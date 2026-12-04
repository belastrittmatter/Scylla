# 0002. Proxy verifies sessions for APIs; handlers remain the authority

- Status: Accepted
- Date: 2026-11-10

## Context

`src/proxy.ts` only checked that a session cookie existed, so any value (a forged `better-auth.session_token=x`) passed for protected API prefixes. Several handlers also treated auth as optional (#96): user search listed all users and used the server's Google directory token; slot finding used the server token for arbitrary emails and unscoped bookings; busy queries resolved arbitrary user ids; `/api/event-types` let `body.userId` override the session; MCP slot tools fell back to server credentials.

## Decision

1. For protected API prefixes the proxy requires a cookie or `Authorization` header and then always calls `auth.api.getSession`; no user or an error returns 401. Pages keep the cheap cookie-presence redirect, and the `(auth)` layout verifies the session.
2. The proxy is defence in depth. Every handler resolves the session itself and fails closed.
3. Scope reads to teammates (`UserService.searchTeammates`, `UserService.areTeammates` in routes, `findSlotsAction` and MCP tools) and never use server Google credentials for user-initiated calls.
4. Cap inputs: search limit 50, slots 20 attendees and 31 days, busy 50 ids and 62 days. The slot cap was 60 days until #165: `findSlots` scans its window synchronously in 15-minute steps, so the range bounds event-loop work (CWE-834). The same 31-day cap applies in `FindSlotsParamsSchema` (REST, actions), the `find_common_meeting_slots` MCP schema and inside `findSlots` for every caller.
5. Return generic 500s and log the real error.
6. Enable `session.cookieCache` (5 minutes) to absorb the double session lookup the proxy introduces.

## Consequences

- Forged cookies are rejected at the edge; optional-auth routes no longer read across tenants.
- Each protected API request resolves the session twice (proxy and handler), mitigated by the cookie cache.
- Session revocation can take up to 5 minutes to take effect.
- Routes outside `PROTECTED_API_PREFIXES` (`/api/agents`, `/api/mcp`, `/api/meeting-invites`, `/api/auth`) rely solely on handler checks; `/api/event-types/[slug]` currently depends on the proxy alone (known issue in `docs/domains/booking.md`).
- The page guard is still presence-only.

## References

Issue #96; PR #101 (`4f3808b`). Slot cap lowered to 31 days: issue #165, PR #169. Commits `f96caad`, `a1738d4`, `3fc136d`, `2e047bb`, `982cf02`, `f0e3483`, `f4be5a5`, `1b17cd4`, `1e83540`, `2f06aa1`, `dcfc49b`, `40bc752`. Earlier proxy work: `f43f059` (PR #12), `7a1d923` (#34), `fa16867` (#69, #72). Tests: `tests/security/issue-96-proxy-routes.test.ts`, `tests/security/issue-165-input-bounds.test.ts`, `tests/api/proxy.test.ts`. Domain docs: `docs/domains/auth.md`, `calendar-google-sync.md`.
