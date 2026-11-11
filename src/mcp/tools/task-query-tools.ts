import type { McpServer } from "@modelcontextprotocol/server";
import { TeamService } from "@/services/team/team-service";
import { TaskService } from "@/services/task/task-service";
import { listTasksSchema } from "../schemas";
import type { McpToolContext } from "../types";
import type { TaskStatus, TaskPriority } from "@/services/task/task-types";
import {
  resolveTeamAndVerifyAccess,
  resolveUserId,
  verifyScope,
} from "./auth-helpers";
import { parseAndValidateDate } from "./task-tool-helpers";

export function registerTaskQueryTools(server: McpServer, ctx: McpToolContext) {
  // list_tasks
  server.registerTool(
    "list_tasks",
    {
      description:
        "Retrieve tasks with flexible filters (team, project, user/assignee, status, priority, deadline horizon, overdue).",
      inputSchema: listTasksSchema,
    },
    async ({
      teamId,
      projectId,
      user: userQuery,
      assigneeId,
      status,
      priority,
      dueBefore,
      deadlineHorizonDays,
      overdue,
      hasActiveSession,
    }) => {
      const scopeErr = verifyScope(ctx, "tasks.readonly");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const targetUserQuery = userQuery || assigneeId;

      const [targetTeamIds, resolvedAssignee] = await Promise.all([
        teamId
          ? resolveTeamAndVerifyAccess(teamId, currentUser.id).then((team) => [
              team.id,
            ])
          : TeamService.listUserTeams(currentUser.id).then((teams) =>
              teams.map((t) => t.id),
            ),
        targetUserQuery
          ? resolveUserId(targetUserQuery, currentUser.id, ctx)
          : Promise.resolve(undefined),
      ]);

      if (!teamId && targetTeamIds.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ tasks: [], count: 0 }, null, 2),
            },
          ],
        };
      }

      let resolvedAssigneeId: string | undefined = undefined;
      if (targetUserQuery) {
        if (resolvedAssignee) {
          resolvedAssigneeId = resolvedAssignee;
        } else {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    filter: {
                      teamId: teamId || null,
                      projectId: projectId || null,
                      user: targetUserQuery || null,
                      resolvedAssigneeId: null,
                      status: status || null,
                      priority: priority || null,
                    },
                    tasks: [],
                    count: 0,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
      }

      let computedDueBefore: Date | undefined = undefined;
      if (dueBefore) {
        const parsed = parseAndValidateDate(dueBefore, "dueBefore");
        if (parsed) computedDueBefore = parsed;
      } else if (deadlineHorizonDays !== undefined) {
        const horizon = new Date();
        horizon.setDate(horizon.getDate() + deadlineHorizonDays);
        computedDueBefore = horizon;
      }

      const allTasks = await TaskService.listTasks({
        teamId: targetTeamIds.length === 1 ? targetTeamIds[0] : targetTeamIds,
        projectId,
        status: status as TaskStatus | TaskStatus[] | undefined,
        priority: priority as TaskPriority | TaskPriority[] | undefined,
        assigneeId: resolvedAssigneeId,
        dueBefore: computedDueBefore,
        overdue,
      });

      const taskIds = allTasks.map((t) => t.id);
      const statsMap = await TaskService.getSessionStats(taskIds);

      let filteredTasks = allTasks;
      if (hasActiveSession !== undefined) {
        filteredTasks = allTasks.filter((t) => {
          const s = statsMap.get(t.id);
          const hasActive = Boolean(s?.activeSessionStartedAt);
          return hasActiveSession ? hasActive : !hasActive;
        });
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                filter: {
                  teamId: teamId || null,
                  projectId: projectId || null,
                  user: targetUserQuery || null,
                  resolvedAssigneeId: resolvedAssigneeId || null,
                  status: status || null,
                  priority: priority || null,
                  hasActiveSession:
                    hasActiveSession !== undefined ? hasActiveSession : null,
                },
                tasks: filteredTasks.map((t) => {
                  const s = statsMap.get(t.id);
                  return {
                    id: t.id,
                    title: t.title,
                    description: t.description,
                    status: t.status,
                    priority: t.priority,
                    teamId: t.teamId,
                    projectId: t.projectId,
                    parentTaskId: t.parentTaskId,
                    creatorId: t.creatorId,
                    assigneeId: t.assigneeId,
                    dueDate: t.dueDate,
                    startDate: t.startDate,
                    position: t.position,
                    estimatedMinutes: t.estimatedMinutes ?? 60,
                    totalSpentSeconds: s?.totalSpentSeconds ?? 0,
                    activeSessionStartedAt: s?.activeSessionStartedAt ?? null,
                    createdAt: t.createdAt,
                  };
                }),
                count: filteredTasks.length,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}
