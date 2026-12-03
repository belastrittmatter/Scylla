import type { McpServer } from "@modelcontextprotocol/server";
import { parseTimestampMs } from "@/lib/timestamps";
import { TeamService } from "@/services/team/team-service";
import { TaskService } from "@/services/task/task-service";
import { UserService } from "@/services/user";
import { getActiveTasksSchema, getTaskTimelineSchema } from "../schemas";
import type { McpToolContext } from "../types";
import {
  resolveTeamAndVerifyAccess,
  resolveUserId,
  verifyScope,
} from "./auth-helpers";

export function registerTaskTimeTools(server: McpServer, ctx: McpToolContext) {
  // get_active_tasks
  server.registerTool(
    "get_active_tasks",
    {
      description:
        "Query tasks currently in progress with active timer sessions across a team or user.",
      inputSchema: getActiveTasksSchema,
    },
    async ({ teamId, userId: userQuery }) => {
      const scopeErr = verifyScope(ctx, "tasks.readonly");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const [targetTeamIds, resolvedAssignee] = await Promise.all([
        teamId
          ? resolveTeamAndVerifyAccess(teamId, currentUser.id).then((team) => [
              team.id,
            ])
          : TeamService.listUserTeams(currentUser.id).then((teams) =>
              teams.map((t) => t.id),
            ),
        userQuery
          ? resolveUserId(userQuery, currentUser.id, ctx)
          : Promise.resolve(undefined),
      ]);

      if (!teamId && targetTeamIds.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ activeTasks: [], count: 0 }, null, 2),
            },
          ],
        };
      }

      if (userQuery && !resolvedAssignee) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ activeTasks: [], count: 0 }, null, 2),
            },
          ],
        };
      }

      const inProgressTasks = await TaskService.listTasks({
        teamId: targetTeamIds.length === 1 ? targetTeamIds[0] : targetTeamIds,
        status: "in_progress",
        assigneeId: resolvedAssignee || undefined,
      });

      if (inProgressTasks.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ activeTasks: [], count: 0 }, null, 2),
            },
          ],
        };
      }

      const taskIds = inProgressTasks.map((t) => t.id);
      const statsMap = await TaskService.getSessionStats(taskIds);

      const now = Date.now();
      const activeTasks = inProgressTasks
        .filter((t) => Boolean(statsMap.get(t.id)?.activeSessionStartedAt))
        .map((t) => {
          const stats = statsMap.get(t.id)!;
          const startedTime = parseTimestampMs(stats.activeSessionStartedAt);
          const elapsedSessionSeconds = Math.max(
            0,
            Math.floor((now - startedTime) / 1000),
          );
          const totalSpentSeconds =
            (stats.totalSpentSeconds || 0) + elapsedSessionSeconds;
          const estMinutes = t.estimatedMinutes ?? 60;
          const estSeconds = estMinutes * 60;
          const isOverBudget = totalSpentSeconds > estSeconds;
          const varianceSeconds = totalSpentSeconds - estSeconds;

          return {
            id: t.id,
            title: t.title,
            description: t.description,
            status: t.status,
            priority: t.priority,
            teamId: t.teamId,
            projectId: t.projectId,
            assigneeId: t.assigneeId,
            dueDate: t.dueDate,
            startDate: t.startDate,
            estimatedMinutes: estMinutes,
            activeSessionStartedAt: stats.activeSessionStartedAt,
            elapsedSessionSeconds,
            totalSpentSeconds,
            budgetStatus: {
              estimatedMinutes: estMinutes,
              estimatedSeconds: estSeconds,
              totalSpentSeconds,
              isOverBudget,
              varianceSeconds,
            },
          };
        });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                activeTasks,
                count: activeTasks.length,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // get_task_timeline
  server.registerTool(
    "get_task_timeline",
    {
      description:
        "Retrieve the chronological work session history for a given task.",
      inputSchema: getTaskTimelineSchema,
    },
    async ({ taskId }) => {
      const scopeErr = verifyScope(ctx, "tasks.readonly");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const taskRecord = await TaskService.getTaskById(taskId);
      if (!taskRecord) {
        throw new Error(`Task with id '${taskId}' not found.`);
      }

      await resolveTeamAndVerifyAccess(taskRecord.teamId, currentUser.id);

      const rawSessions = await TaskService.getTaskTimeSessions(taskId);

      const userIds = Array.from(
        new Set(
          rawSessions
            .map((s) => s.userId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const userMap = await UserService.getUserSummaries(userIds);

      const now = Date.now();
      let cumulativeSpentSeconds = 0;

      const sessions = rawSessions.map((s) => {
        const sessionUser = s.userId ? userMap.get(s.userId) : null;
        let durationSeconds = s.durationSeconds || 0;
        const isActive = !s.endedAt;

        if (isActive) {
          durationSeconds = Math.max(
            0,
            Math.floor((now - new Date(s.startedAt).getTime()) / 1000),
          );
        }

        cumulativeSpentSeconds += durationSeconds;

        return {
          id: s.id,
          userId: s.userId,
          userName: sessionUser?.name || null,
          userEmail: sessionUser?.email || null,
          startedAt: s.startedAt.toISOString(),
          endedAt: s.endedAt ? s.endedAt.toISOString() : null,
          durationSeconds,
          isActive,
        };
      });

      const estMinutes = taskRecord.estimatedMinutes ?? 60;
      const estSeconds = estMinutes * 60;
      const budgetVarianceSeconds = cumulativeSpentSeconds - estSeconds;
      const isOverBudget = cumulativeSpentSeconds > estSeconds;

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                task: {
                  id: taskRecord.id,
                  title: taskRecord.title,
                  status: taskRecord.status,
                  priority: taskRecord.priority,
                  estimatedMinutes: estMinutes,
                },
                sessions,
                sessionCount: sessions.length,
                totalSpentSeconds: cumulativeSpentSeconds,
                budgetVarianceSeconds,
                isOverBudget,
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
