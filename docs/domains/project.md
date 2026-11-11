# Project

Code paths: `src/services/project/**` `src/app/api/projects/**` `src/app/(auth)/projects/**` `src/app/(auth)/teams/[slug]/projects/**` `src/components/projects/**` `src/hooks/use-projects.ts` `src/mcp/tools/project-crud-tools.ts` `src/db/schema/teams.ts`

## Purpose

Named, coloured, status-tracked groupings of tasks inside one team. Bookings can optionally link to a project. Managing (create, update, delete) is admin+; reading is open to any team member.

## Entry points

- `src/services/project/project-service.ts` (`ProjectService`, no authorization inside).
- `resolveProject` in `src/mcp/tools/auth-helpers.ts` (id, then slug-in-team, then slug across the caller's teams).
- Tests to start from: `tests/services/project.test.ts`, `tests/api/projects.test.ts`.

## Data

Schema: `src/db/schema/teams.ts` (`project`). Not obvious from it:

- Slugs are unique per team, not globally.
- `task.projectId` CASCADEs (deleting a project deletes its tasks); `booking.projectId` is SET NULL.

## Invariants

1. Only team owners and admins create, update or delete projects, on every path (REST, action, MCP).
2. Any member, including viewers, may read the team's projects; non-members get 403 (REST) or `null` from `resolveProject`.
3. A project belongs to exactly one team; tasks may only reference projects of their own team.
4. Slugs are `slugify`'d and unique per team; duplicates are 409 on REST.
5. Foreign projects never resolve for non-members (`resolveProject` checks membership when `userId` is given).

## Authorization model

- Manage: `TeamService.isTeamAdminOrOwner(teamId)` (REST), `hasTeamRole(role, "admin")` after `TeamService.getUserRole` (action), `resolveTeamAndVerifyAccess(..., "admin")` (MCP).
- Read: `TeamService.isTeamMember` (REST), `resolveTeamAndVerifyAccess` with no role (MCP).
- `ProjectService` itself performs NO authorization.
- MCP scopes: `projects.readonly` (also accepts `projects.read`; implied by manage/delete), `projects.manage`, `projects.delete`.
- UI: the `canManage` prop derives from `canManageTeam(role)` (display only).

## Gotchas

- Known issue (unfixed): `resolveProject`'s slug fallback picks the FIRST matching slug across all of the caller's teams, so it is ambiguous when two of the caller's teams share a project slug.
- Known issue (unfixed): `create_project` via MCP returns raw DB unique-violation text, while REST maps it to 409.
- Deleting a project silently deletes all its tasks, comments and sessions; no REST, MCP or UI path warns.
- Project tools are scattered: `list_projects` and `create_project` sit in `task-tools.ts`, `createProjectAction` in `task-actions.ts`.
- Project slugs are not checked against the UUID shape (team slugs are). `updateProject` can change a slug that UI URLs depend on.
- `get_task_board`'s `projectId` is looked up by id only; `GET /api/projects?slug=` requires `teamId`. REST `?status=` is validated against the enum (400 on invalid).
- `ProjectService.listProjects` is unscoped and has no callers.

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (admin-only project management, #99)
- See also `docs/domains/team.md`, `docs/domains/task.md`
