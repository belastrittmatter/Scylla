# Project

Code paths: `src/services/project/**` `src/app/api/projects/**` `src/app/(auth)/projects/**` `src/app/(auth)/teams/[slug]/projects/**` `src/components/projects/**` `src/hooks/use-projects.ts` `src/mcp/tools/project-crud-tools.ts` `src/db/schema.ts`

## Purpose

Named, coloured, status-tracked groupings of tasks inside one team. Bookings can optionally link to a project. Managing (create, update, delete) is admin+; reading is open to any team member.

## Entry points

- Service: `src/services/project/project-service.ts` (`ProjectService`: `createProject`, `getProjectById`, `getProjectBySlug`, `listProjectsByTeam`, `listProjectsByTeams`, `updateProject`, `deleteProject`). Types: `project-types.ts` (status `planning|active|paused|completed|archived`, hex color regex).
- REST: `src/app/api/projects/route.ts` (GET list, POST), `projects/[id]/route.ts` (GET, PATCH, DELETE).
- Server Action: `createProjectAction` in `src/actions/task-actions.ts`.
- MCP: `get_project`, `update_project`, `delete_project` (`project-crud-tools.ts`); `list_projects`, `create_project` live in `task-tools.ts`. Resolution helper `resolveProject(idOrSlug, userId?, teamId?)` in `src/mcp/tools/auth-helpers.ts` (id, then slug-in-team, then slug across the caller's teams).
- UI: `src/components/projects/` (`team-projects-tab.tsx` etc.), `src/hooks/use-projects.ts`. Pages under `src/app/(auth)/projects/` and `teams/[slug]/projects/` only redirect.

## Data

| Table / column      | Notes                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `project`           | `teamId` CASCADE; `status` text default `active`; unique `(teamId, slug)` (slugs unique per team, not globally) |
| `task.projectId`    | CASCADE: deleting a project deletes its tasks                                                                   |
| `booking.projectId` | SET NULL: bookings are only unlinked                                                                            |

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

## Covering tests

- `tests/services/project.test.ts`, `tests/db/team-project-task.test.ts`
- `tests/api/projects.test.ts`, `tests/api/mcp-project-crud.test.ts`, `tests/api/mcp-tools.test.ts`
- `tests/security/issue-99-mcp-roles.test.ts`
- `tests/actions/task-actions.test.ts`
- `tests/ui/team-project-ui.test.ts`, `tests/ui/teams-routes.test.ts`

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (admin-only project management, #99)
- See also `docs/domains/team.md`, `docs/domains/task.md`
