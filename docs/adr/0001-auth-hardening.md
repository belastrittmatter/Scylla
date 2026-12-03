# 0001. Authorization hardening: session-only identity, one shared rule per domain

- Status: Accepted
- Date: 2026-11-10

## Context

A static audit (issues #93 to #99, filed 2026-11-09) found the same bug class in Server Actions, REST routes and MCP tools: a surface skipped or weakened an authorization check that another surface enforced.

- Server Actions are public POST endpoints, yet some skipped auth (`updateTaskAction` swallowed `resolveActionUserId` errors, `createProjectAction` had none) and `resolveActionUserId` had a dev/test fallback to a client id or a hard-coded user.
- Clients could choose identity: `organizerUserId` in bookings and meeting-invite creation (#94), `x-user-id` as booking organizer.
- REST and Actions used different booking rules (attendees could modify through Actions). Team membership matched `id OR slug`, so a slug could equal another team's UUID.
- Team roles: admins could grant `owner` or demote admins, viewers were not enforced in MCP, cross-team `projectId`/`assigneeId` were accepted, role checks raced (#99).
- Series cancel (#95) matched a LIKE on a user-controlled description and deleted Google events with default credentials.

## Decision

1. Identity comes only from the verified session. `resolveActionUserId()` throws without one, with no fallback; client-supplied `organizerUserId`/`userId` are ignored. The only remaining exceptions are test-only (`NODE_ENV=test`, no session): the `x-user-id` header and a non-`"me"` explicit id in `resolveUserId`.
2. One rule per domain, enforced in services and shared by Actions, REST and MCP: `BookingService.canModify`; `TeamService.resolveTeamId` (id before slug) with membership by id only and UUID-shaped slugs rejected; `TaskService.updateTask`/`deleteTask` take an actor and enforce write access via `TaskAccessError`; viewer is read-only (`canMutateTasks`); team role changes happen in one row-locked transaction (`lockAndAuthorizeMemberChange`); project management needs admin/owner; assignees must be team members.
3. Fail closed and do not leak: not-found vs denied mapping, generic 500s with server-side logging, MCP tools return tool errors when there is no user.
4. Every fix ships a regression test: `tests/security/issue-<N>-<slug>.test.ts` and `tests/actions/anonymous-actions.test.ts`; sessions are stubbed with `tests/test-utils/mock-session.ts`.

## Consequences

- The same authorization applies on all three entry surfaces; viewers are truly read-only; no client-chosen identity.
- Services now need an actor id (signature churn); tests cannot pass header/body ids to Actions.
- Some service methods still do not authorize (`TeamService.updateTeam`, `deleteTeam`, `addTeamMember`, `ProjectService.*`); callers must gate them. See the domain docs.
- Parity gaps remain between surfaces (documented as known issues in `docs/domains/`).
- The recurring bug class motivates the structure test for issue #115 (every route and MCP tool calls an authorization check).

## References

Issues #93, #94, #95, #99, #66, #67, #68. PRs #100 (`7452d44`), #103 (`c81d0d9`), #102 (`eb31a7c`), #106 (`8036d81`); precursors #70, #71, #73. Commits `c6212ce`, `03f1df1`, `07dea77`, `e96640c`, `394617c`, `ca4d6e4`, `0001bb4`, `e42419e`, `bb2d2e9`, `a692613`, `de417b9`, `338b99b`, `d39a52b`, `f0f3ec7`, `7742812`. Domain docs: `docs/domains/booking.md`, `team.md`, `task.md`, `project.md`, `meeting-invite.md`.
