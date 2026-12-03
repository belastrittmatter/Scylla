# 0005. Google sign-in may claim unverified placeholder users

- Status: Accepted
- Date: 2026-11-10

## Context

Adding a team member by email creates a placeholder `user` row (`TeamService.addTeamMember`) before that person has ever signed in. When they later sign in with Google, better-auth must link the Google account to the existing row; by default it refuses because the local email is unverified (#111).

## Decision

Configure `account.accountLinking` with `enabled: true`, `trustedProviders: ["google"]` and `requireLocalEmailVerified: false`.

## Consequences

- Invited users keep their team memberships after first sign-in.
- This is safe only while email/password sign-up is disabled: otherwise anyone could pre-register an invitee's email and take over the account. ADR 0004 is the precondition.
- `tests/lib/auth-config.test.ts` guards both settings; changing either requires a new ADR.

## References

Issue #111; PR #112 (`be71bd5`); commit `18edd70`. Domain docs: `docs/domains/auth.md`, `docs/domains/team.md`.
