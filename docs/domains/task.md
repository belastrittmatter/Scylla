# Task

Code paths: `src/services/task/**` `src/lib/domain/task-permissions.ts` `src/actions/task-actions.ts` `src/app/api/tasks/**` `src/mcp/tools/task-*.ts` `src/db/schema/tasks.ts`

## Purpose

Team-scoped work items with status, priority, assignee, optional start date (never after the due date), due date and estimate, plus comments and automatic time tracking (one active session while `in_progress`). Serves the `/tasks` workspace (Me/Team scope; list, board, timeline) and the MCP task and kanban-board tools.

## Entry points

- `src/services/task/task-service.ts` (`TaskService`); write rule `canMutateTasks` in `src/lib/domain/task-permissions.ts`.
- MCP: `src/mcp/tools/task-tools.ts` (aggregator over the `task-*-tools.ts` modules), `task-crud-tools.ts`. UI: `src/components/tasks/task-dashboard.tsx`.
- Tests to start from: `tests/services/task.test.ts`, `tests/api/tasks.test.ts`, `tests/security/issue-99-team-task-mcp.test.ts`.

## Data

Schema: `src/db/schema/tasks.ts` (`task`, `task_comment`, `task_time_session`). Not obvious from it:

- `status`/`priority` are plain text validated by zod (no DB enum).
- `task_time_session` has a partial unique index on `taskId WHERE ended_at IS NULL` (one active session per task).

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

- MCP task output carries `parentTaskId` and `subTaskProgress` (`{ total, resolved }`, `null` without sub-tasks) on `get_task`, `list_tasks`, `get_task_board`, `get_active_tasks` and `update_task` (`TaskService.getSubTaskProgress`). Sub-tasks cannot be re-parented via `update_task`.
- Read (list, get, board, timeline, comments): any member incl. viewers. REST/actions: `TeamService.isTeamMember`; MCP: `resolveTeamAndVerifyAccess(teamId, uid)` with no role.
- Write: `canMutateTasks` via `TaskService.getWriteAccess` / `assertWriteAccess`. MCP `add_task_comment` uses `resolveTeamAndVerifyAccess(..., "member")`; the comment action uses `getWriteAccess`.
- No authorization in the service: `getTaskById`, `listTasks`, `getTaskComments`, `createTaskComment`, `getTaskTimeSessions`, `startTaskSession`, `stopTaskSession`, `reorderTaskPositions`. The caller must gate them.
- MCP scopes: `tasks.readonly` (implied by write/delete), `tasks.write`, `tasks.delete` (never implied by bare `tasks`). Two styles: `verifyScope(ctx, ...)` returns an error result (`task-{query,write,board,time}-tools.ts`); `ctx.assertScope(...)` throws inside try/catch + `formatToolError` (`task-crud-tools.ts`).

## Gotchas

- Known issue (unfixed): REST `POST /api/tasks` by a viewer returns 500, not 403 (`createTask` throws a plain `Error`, the route maps only "not found"). Cross-team assignee errors on POST/PATCH are also 500s.
- Known issue (unfixed): the id-probing rule is inconsistent: `GET /api/tasks/[id]` returns 403 to non-members (PATCH/DELETE 404); actions answer "Access denied" vs "Task not found"; MCP `get_task`/`update_task`/`get_task_timeline` throw `Access denied to team '<teamId>'`, leaking the team id.
- Known issue (unfixed): MCP `list_tasks` echoes `filter.resolvedAssigneeId`, and the MCP `resolveUserId` resolves ANY registered user by id or email, so it maps emails to user ids across tenants (`remove_team_member` and `update_team_member_role` use the same resolver).
- The task query/write/board/time handlers (and `list_projects`/`create_project`/`list_teams`) THROW on domain errors (tests assert `.rejects.toThrow`); CRUD tools return `isError` results. Do not harmonize inside a pure refactor.
- `updateTaskAction` cannot change a project (`UpdateTaskPayloadSchema` has no `projectId`); only REST PATCH and MCP `update_task` can.
- Status changes are not transactional (session started/stopped before the row update). `reorderTaskPositions` has no callers.
- Cascades: deleting a project deletes its tasks; deleting a user deletes every task they created.
- `TaskUser.role` is the user's GLOBAL role; team roles come from `WorkspaceData.teamMembers` (with a synthetic owner row).
- Timestamp helpers (`parseDbTimestampToIso`, `parseTimestampMs`) live in `src/lib/timestamps.ts` (`task-utils.ts` re-exports them for components). Session stats come from `TaskSessionService.getSessionStats` (shared by the workspace service and MCP tools); user names from `UserService.getUserSummaries`. Task MCP tools no longer import `@/db`.
- REST `GET /api/tasks` casts `status`/`priority` filters without validating.

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (actor-taking services, viewer read-only, #99)
- `docs/adr/0003-agent-auth-mcp-oauth.md` (scopes)
- See also `docs/domains/team.md`, `docs/domains/project.md`
