# 0004. Google is the only sign-in method

- Status: Accepted
- Date: 2026-11-10

## Context

The app began with email/password plus Google. Scheduling depends on the user's Google account (calendar, free/busy, directory scopes), so password accounts had no calendar and added an unverified-signup surface (#77).

## Decision

Remove email/password from the UI and the server config (no `emailAndPassword` block, so it is disabled). Google is the only provider, requesting calendar and directory scopes with offline access and forced consent. `/auth/sign-up` redirects to `/auth/sign-in` in `next.config.ts`, and OAuth errors return to the sign-in page.

## Consequences

- All Google access uses the user's own `account` row.
- Enables ADR 0005 (account linking is only safe without password sign-up).
- Vendored sign-up, reset-password, verify-email and 2FA components remain in `src/components/auth/` but are unreachable; no `twoFactor` plugin is configured.
- Re-enabling email/password requires revisiting `requireLocalEmailVerified` first.

## References

Issue #77; PR #107 (`1937275`). Commits `9995d09`, `eb68bab`, `d972449`. Domain doc: `docs/domains/auth.md`.
