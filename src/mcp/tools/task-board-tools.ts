import type { McpServer } from "@modelcontextprotocol/server";
import { TaskService } from "@/services/task/task-service";
import { UserService } from "@/services/user";
import { getTaskBoardSchema } from "../schemas";
import { buildTaskBoardMarkdown } from "@/utils/mcp-markdown-builder";
import { getTaskBoardUiHtml } from "@/utils/mcp-ui-builder";
import type { McpToolContext } from "../types";
import {
  resolveProject,
  resolveTeamAndVerifyAccess,
  verifyScope,
} from "./auth-helpers";
import { loadTaskExtras } from "./task-tool-helpers";

export function registerTaskBoardTools(server: McpServer, ctx: McpToolContext) {
  // Register UI Resource for MCP Apps (SEP-1865)
  server.registerResource(
    "task_kanban_board_app",
    "ui://tasks/kanban-board",
    {
      mimeType: "text/html;profile=mcp-app",
      description:
        "MCP App UI resource for get_task_board. Renders a 5-column Kanban board (todo, in_progress, in_review, done, cancelled) with priority filtering and drag-and-drop status updates via update_task.",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/html;profile=mcp-app",
          text: getTaskBoardUiHtml(),
        },
      ],
    }),
  );

  // get_task_board
  server.registerTool(
    "get_task_board",
    {
      description:
        "Show one team's tasks (optionally one project, by ID or slug) as a Kanban board grouped by status (todo, in_progress, in_review, done, cancelled). Use list_tasks instead for filtered or cross-team searches. Returns a Markdown Kanban summary and mounts the interactive task_kanban_board_app (ui://tasks/kanban-board) supporting priority filtering and drag-and-drop status updates via update_task.",
      inputSchema: getTaskBoardSchema,
      _meta: {
        ui: {
          resourceUri: "ui://tasks/kanban-board",
          visibility: ["model", "app"],
        },
        "ui/resourceUri": "ui://tasks/kanban-board",
      },
    },
    async ({ teamId, projectId }) => {
      const scopeErr = verifyScope(ctx, "tasks.readonly");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const team = await resolveTeamAndVerifyAccess(teamId, currentUser.id);
      const projectObj = await resolveProject(
        projectId,
        currentUser.id,
        team.id,
      );

      if (projectId && (!projectObj || projectObj.teamId !== team.id)) {
        throw new Error(
          `Project '${projectId}' not found in team '${team.name}'.`,
        );
      }

      const tasks = await TaskService.listTasks({
        teamId: team.id,
        projectId: projectObj?.id,
      });

      const assigneeIds = Array.from(
        new Set(
          tasks
            .map((t) => t.assigneeId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const assigneeMap = await UserService.getUserSummaries(assigneeIds);

      const taskIds = tasks.map((t) => t.id);
      const { statsMap, subTaskFields } = await loadTaskExtras(taskIds);

      const fullTasks = tasks.map((t) => {
        const assignee = t.assigneeId ? assigneeMap.get(t.assigneeId) : null;
        const stats = statsMap.get(t.id);
        return {
          id: t.id,
          title: t.title,
          description: t.description,
          status: t.status,
          priority: t.priority,
          assigneeName: assignee?.name || assignee?.email || null,
          dueDate: t.dueDate,
          startDate: t.startDate,
          ...subTaskFields(t),
          estimatedMinutes: t.estimatedMinutes ?? 60,
          totalSpentSeconds: stats?.totalSpentSeconds ?? 0,
          activeSessionStartedAt: stats?.activeSessionStartedAt ?? null,
        };
      });

      const markdown = buildTaskBoardMarkdown({
        teamName: team.name,
        projectName: projectObj?.name,
        tasks: fullTasks,
      });

      const structuredContent = {
        teamId: team.id,
        projectId: projectObj?.id,
        teamName: team.name,
        projectName: projectObj?.name,
        tasks: fullTasks,
      };

      const html = getTaskBoardUiHtml(structuredContent);

      return {
        content: [
          {
            type: "text",
            text: markdown,
          },
          {
            type: "resource",
            resource: {
              uri: "ui://tasks/kanban-board",
              mimeType: "text/html;profile=mcp-app",
              text: html,
            },
          },
        ],
        structuredContent,
      };
    },
  );
}
