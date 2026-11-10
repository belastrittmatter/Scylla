# Team

Code paths: `src/services/team/**` `src/app/api/teams/**` `src/app/(auth)/teams/page.tsx` `src/app/(auth)/teams/[slug]/page.tsx` `src/lib/team-pages.ts` `src/components/teams/**` `src/hooks/use-teams.ts` `src/hooks/use-teammate-options.ts` `src/mcp/tools/team-crud-tools.ts` `src/mcp/tools/team-member-tools.ts` `src/mcp/tools/auth-helpers.ts` `src/db/schema.ts`

## Purpose

Teams are the tenant boundary: projects, tasks and the "teammate" relation hang off `team` / `team_member`. This domain owns team CRUD, membership and the owner/admin/member/viewer role model every other domain uses.

## Entry points

- Service: `src/services/team/team-service.ts` (`TeamService`: `createTeam`, `getTeamById`, `getTeamBySlug`, `resolveTeamId`, `getUserRole`, `isTeamAdminOrOwner`, `isTeamMember`, `listUserTeams`, `addTeamMember`, `removeTeamMember`, `updateMemberRole`, `updateTeam`, `deleteTeam`, `listTeamMembers`). Member rules: `lockAndAuthorizeMemberChange`; error `TeamPermissionError`.
- Role rule: `hasTeamRole(role, min)` + `ROLE_PRIORITY` in `src/services/team/team-types.ts` (owner 0 > admin 1 > member 2 > viewer 3).
- Also in `src/services/team/`: `team-helpers.ts`, `team-summaries.ts`, `team-types.ts`.
- Teammate relation (used by calendar, booking, invites): `UserService.getTeammateIds`, `UserService.areTeammates` in `src/services/user.ts`.
- REST: `src/app/api/teams/route.ts`, `teams/[id]/route.ts`, `teams/[id]/members/route.ts`, `teams/[id]/members/[userId]/route.ts`.
- MCP: `create_team`, `get_team`, `update_team`, `delete_team` (`team-crud-tools.ts`); `add_team_member`, `remove_team_member`, `update_team_member_role` (`team-member-tools.ts`); `list_teams` lives in `src/mcp/tools/task-tools.ts`.
- Pages: `src/app/(auth)/teams/page.tsx`, `teams/[slug]/page.tsx` via `src/lib/team-pages.ts` (`loadTeamSummaries`, `loadTeamForMember`); UI `src/components/teams/`.

## Data

| Table         | Notes                                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `team`        | `slug` globally unique; `ownerId` -> `user.id` ON DELETE CASCADE                                         |
| `team_member` | `role` is plain text (default `member`, no enum/check); unique `(teamId, userId)`; cascades on team/user |
| `user.role`   | a GLOBAL admin/member flag, unrelated to team roles (only used for room sync)                            |

## Invariants

1. `createTeam` inserts the team and an `owner` member row in one transaction.
2. `team.ownerId` is authoritative: `getUserRole` returns owner for it before reading the member row; nobody can change or remove that user's role. Deleting a team requires `ownerId` (a member row with role `owner` is not enough), though such a row does rank as owner for member management.
3. One member-change rule set for REST and MCP, enforced inside `lockAndAuthorizeMemberChange` under a `SELECT ... FOR UPDATE` on the team row: self-remove allowed (except the `ownerId` user); otherwise admin+; only owners grant `owner`; admins cannot modify owners or other admins (except themselves).
4. Membership checks match by id only. Slugs are resolved first with `resolveTeamId` (exact id wins over slug).
5. Team slugs cannot look like a UUID (create and update).
6. Role ranking goes only through `hasTeamRole` / `ROLE_PRIORITY`; unknown role strings rank as nothing.
7. A non-member sees nothing: team page `notFound()`, REST GET 403.

## Authorization model

- Roles: owner (by `ownerId` or member row) > admin > member > viewer. Viewers are teammates for calendar purposes.
- Service-enforced: `removeTeamMember`, `updateMemberRole` (take `callerId`).
- NOT enforced by the service (caller must gate): `createTeam`, `updateTeam`, `deleteTeam`, `addTeamMember`.
  - REST: `updateTeam` <- `isTeamAdminOrOwner`; `deleteTeam` <- `team.ownerId === callerId`; `addTeamMember` <- `getUserRole` + `hasTeamRole(..., "admin")` + owner-grant rule.
  - MCP: `resolveTeamAndVerifyAccess(teamIdOrSlug, userId, role?)` in `src/mcp/tools/auth-helpers.ts` (`"owner"` means `team.ownerId` only); scopes `teams.readonly`, `teams.manage`, `teams.delete` (never implied by bare `teams`).
  - UI: `canManageTeam(role)` in `src/components/teams/team-roles.ts` is display-only.

## Gotchas

- Known issue (unfixed): self-leave differs: the service lets members remove themselves, but MCP `remove_team_member` requires admin first, so a member cannot leave via MCP.
- Known issue (unfixed): `src/mcp/instructions.ts` and `src/mcp/prompts.ts` tell the model to call `list_team_members`, which does not exist (use `get_team`); `tests/api/mcp-prompts.test.ts` asserts the stale string.
- Known issue (unfixed): a duplicate `addTeamMember` hits the unique index and surfaces as a 500 with a raw DB message.
- Slugs are not accepted everywhere: `PATCH /api/teams/[id]`, `GET/POST .../members` and `GET /api/projects?teamId=` take the id only; `GET/DELETE /api/teams/[id]` accept id or slug.
- `GET /api/teams` returns 400 (not 401) without a user. REST GET team returns every member's email.
- Cascade: deleting a user deletes every team they own, and with it that team's projects, tasks, comments and sessions.
- Removing someone from a team immediately cuts their calendar visibility (teammate relation).
- Layering debt: `src/lib/team-pages.ts` imports `@/db`; `src/components/teams/team-roles.ts` and `use-team-members.ts` import runtime values (`TeamRoleSchema`, `ROLE_PRIORITY`) from `@/services/team/team-types`.

## Covering tests

- `tests/services/team.test.ts`, `tests/db/team-project-task.test.ts`
- `tests/api/teams.test.ts`, `tests/api/mcp-team-crud.test.ts`
- `tests/security/issue-99-team-members.test.ts`, `tests/security/issue-99-team-task-mcp.test.ts` (role escalation, slugs)
- `tests/ui/teams-routes.test.ts`, `tests/ui/team-project-ui.test.ts`
- `tests/actions/task-actions.test.ts` (slug/id collision)

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (id-before-slug, row-locked role changes, #99)
- `docs/adr/0005-account-linking-invited-users.md` (placeholder users created by `addTeamMember`)
- See also `docs/domains/project.md`, `docs/domains/task.md`
