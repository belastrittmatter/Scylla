# Task

Code paths: `src/services/task/**` `src/services/task-seed.ts` `src/app/api/tasks/**` `src/app/(auth)/tasks/**` `src/actions/task-actions.ts` `src/actions/task-action-types.ts` `src/components/tasks/**` `src/components/mcp-ui/task-board-*.ts*` `src/mcp/tools/task-*.ts` `src/db/schema.ts`

## Purpose

Team-scoped work items with status, priority, assignee, optional start date (never after the due date), due date and estimate, plus comments and automatic time tracking (one active session while `in_progress`). Serves the `/tasks` workspace (Me/Team scope; list, board, timeline) and the MCP task and kanban-board tools.

## Entry points

- Services in `src/services/task/`: `task-service.ts` (`TaskService`: `createTask`, `updateTask`, `deleteTask`, `getWriteAccess`, `assertWriteAccess`, `TaskAccessError`), `task-permissions.ts` (`canMutateTasks`), `task-query-service.ts`, `task-session-service.ts` (time sessions), `task-workspace-service.ts` (`getWorkspaceData`, comments), `task-types.ts`, `workspace-types.ts`.
- REST: `src/app/api/tasks/route.ts`, `tasks/[id]/route.ts`.
- Server Actions: `src/actions/task-actions.ts` (`getWorkspaceDataAction`, `updateTaskStatusAction`, `updateTaskAction`, `createTaskAction`, `getTaskCommentsAction`, `createTaskCommentAction`; also `createProjectAction`, which belongs to the project domain). Zod payloads: `src/actions/schemas.ts`.
- MCP: `src/mcp/tools/task-tools.ts` (`list_tasks`, `create_task`, `update_task`, `get_task_board`, `get_active_tasks`, `get_task_timeline`, resource `ui://tasks/kanban-board`); `task-crud-tools.ts` (`get_task`, `delete_task`, `add_task_comment`, `list_task_comments`).
- UI: `src/app/(auth)/tasks/[[...slug]]/page.tsx` -> `src/components/tasks/task-dashboard.tsx`; `task-selectors.ts` (`makeCanEditTask` mirrors the server rule); MCP UI `src/components/mcp-ui/task-board-app.tsx`.

## Data

| Table               | Notes                                                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task`              | `status`/`priority` text (zod-enforced, no DB enum); `projectId` nullable CASCADE; `teamId` CASCADE; `creatorId` notNull CASCADE; `assigneeId` SET NULL; `estimatedMinutes` default 60 |
| `task_comment`      | cascades on task and user                                                                                                                                                              |
| `task_time_session` | partial unique index `task_time_session_active_task_idx` on `taskId WHERE ended_at IS NULL`; `userId` SET NULL                                                                         |

## Invariants

1. Write rule: team owner, admin and member may create, update, delete or comment on ANY task in the team; viewers are read-only; non-members have no access. Single pure rule `canMutateTasks`, evaluated via `TaskService.getWriteAccess`.
2. `updateTask` and `deleteTask` take an actor and enforce write access inside the service; `createTask` enforces through the required `creatorId`.
3. Non-members must not probe ids: `not_member` surfaces as "not found" (REST PATCH/DELETE 404, MCP `delete_task`).
4. Assignees must be team members (service on create/update, and again in actions). `projectId` must belong to the task's team.
5. `teamId` is resolved once and used for both the check and the write (`resolveTeamId` in actions, `resolveTeamAndVerifyAccess(...).id` in MCP).
6. Time sessions: at most one active per task (DB partial unique index + `onConflictDoNothing`); entering `in_progress` starts one, leaving stops it; sessions under 60s are deleted (`MIN_TASK_SESSION_DURATION_SECONDS`).
7. `getWorkspaceData` is scoped to the caller's teams (owner or member); no user yields an empty payload.
8. Server Actions trust only the session. Comment content is trimmed and non-empty.
9. The UI mirrors the server rule (viewers see no mutate controls) but the server is the authority.

## Authorization model

- Read (list, get, board, timeline, comments): any member incl. viewers. REST/actions: `TeamService.isTeamMember`; MCP: `resolveTeamAndVerifyAccess(teamId, uid)` with no role.
- Write: `canMutateTasks` via `TaskService.getWriteAccess` / `assertWriteAccess`. MCP `add_task_comment` uses `resolveTeamAndVerifyAccess(..., "member")`; the comment action uses `getWriteAccess`.
- No authorization in the service: `getTaskById`, `listTasks`, `getTaskComments`, `createTaskComment`, `getTaskTimeSessions`, `startTaskSession`, `stopTaskSession`, `reorderTaskPositions`. The caller must gate them.
- MCP scopes: `tasks.readonly` (implied by write/delete), `tasks.write`, `tasks.delete` (never implied by bare `tasks`). Two styles: `verifyScope(ctx, ...)` returns an error result (`task-tools.ts`); `ctx.assertScope(...)` throws inside try/catch + `formatToolError` (`task-crud-tools.ts`).

## Gotchas

- Known issue (unfixed): REST `POST /api/tasks` by a viewer returns 500, not 403 (`createTask` throws a plain `Error`, the route maps only "not found"). Cross-team assignee errors on POST/PATCH are also 500s.
- Known issue (unfixed): the id-probing rule is inconsistent: `GET /api/tasks/[id]` returns 403 to non-members (PATCH/DELETE 404); actions answer "Access denied" vs "Task not found"; MCP `get_task`/`update_task`/`get_task_timeline` throw `Access denied to team '<teamId>'`, leaking the team id.
- Known issue (unfixed): MCP `list_tasks` echoes `filter.resolvedAssigneeId`, and the MCP `resolveUserId` resolves ANY registered user by id or email, so it maps emails to user ids across tenants (`remove_team_member` and `update_team_member_role` use the same resolver).
- `task-tools.ts` handlers THROW on domain errors (tests assert `.rejects.toThrow`); CRUD tools return `isError` results. Do not harmonize inside a pure refactor.
- `updateTaskAction` cannot change a project (`UpdateTaskPayloadSchema` has no `projectId`); only REST PATCH and MCP `update_task` can.
- Status changes are not transactional (session started/stopped before the row update). `reorderTaskPositions` has no callers.
- Cascades: deleting a project deletes its tasks; deleting a user deletes every task they created.
- `TaskUser.role` is the user's GLOBAL role; team roles come from `WorkspaceData.teamMembers` (with a synthetic owner row).
- Reverse layering debt: `task-workspace-service.ts` and `task-tools.ts` import timestamp helpers from `@/components/tasks/task-utils`; `task-selectors.ts` imports `canMutateTasks` from `@/services/task/task-permissions` at runtime; `task-tools.ts` imports `@/db`.
- REST `GET /api/tasks` casts `status`/`priority` filters without validating.

## Covering tests

- `tests/services/task.test.ts`, `tests/services/task-permissions.test.ts`, `tests/services/task-workspace-service.test.ts`, `tests/db/team-project-task.test.ts`
- `tests/api/tasks.test.ts`, `tests/api/task-delete-permissions.test.ts`, `tests/api/mcp-task-crud.test.ts`, `tests/api/mcp-tools.test.ts`
- `tests/actions/task-actions.test.ts`, `tests/actions/anonymous-actions.test.ts`
- `tests/security/issue-99-team-task-mcp.test.ts`
- `tests/utils/task-selectors.test.ts`, `tests/utils/task-routing.test.ts`, `tests/utils/task-utils.test.ts`, `tests/utils/task-move.test.ts`, `tests/utils/task-timeline.test.ts`, `tests/utils/mcp-task-mapping.test.ts`

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (actor-taking services, viewer read-only, #99)
- `docs/adr/0003-agent-auth-mcp-oauth.md` (scopes)
- See also `docs/domains/team.md`, `docs/domains/project.md`
