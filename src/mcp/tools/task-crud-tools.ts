import type { McpServer } from "@modelcontextprotocol/server";
import { TaskService } from "@/services/task/task-service";
import type { McpToolContext } from "../types";
import {
  getTaskSchema,
  deleteTaskSchema,
  addTaskCommentSchema,
  listTaskCommentsSchema,
} from "../schemas/crud-schemas";
import {
  resolveTeamAndVerifyAccess,
  formatToolSuccess,
  formatToolError,
} from "./auth-helpers";

export function registerTaskCrudTools(server: McpServer, ctx: McpToolContext) {
  server.registerTool(
    "get_task",
    {
      description:
        "Retrieve one task by ID with assignee, creator, project, sub-tasks (subTasks, subTaskProgress) and discussion comments.",
      inputSchema: getTaskSchema,
    },
    async ({ taskId }) => {
      try {
        ctx.assertScope("tasks.readonly");
        const [currentUser, task] = await Promise.all([
          ctx.getCurrentUser(),
          TaskService.getTaskById(taskId),
        ]);
        if (!task) throw new Error(`Task '${taskId}' not found.`);
        const [, comments] = await Promise.all([
          resolveTeamAndVerifyAccess(task.teamId, currentUser.id),
          TaskService.getTaskComments(task.id),
        ]);
        return formatToolSuccess({ task: { ...task, comments } });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "delete_task",
    {
      description:
        "Delete a task by task ID (team members only; viewers cannot delete).",
      inputSchema: deleteTaskSchema,
    },
    async ({ taskId }) => {
      try {
        ctx.assertScope("tasks.delete");
        const [currentUser, task] = await Promise.all([
          ctx.getCurrentUser(),
          TaskService.getTaskById(taskId),
        ]);
        if (!task || !(await TaskService.deleteTask(task.id, currentUser.id))) {
          throw new Error(`Task '${taskId}' not found.`);
        }
        return formatToolSuccess({
          message: `Task '${task.title}' deleted successfully`,
          taskId: task.id,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "add_task_comment",
    {
      description: "Add a discussion comment or note to a task.",
      inputSchema: addTaskCommentSchema,
    },
    async ({ taskId, content }) => {
      try {
        ctx.assertScope("tasks.write");
        const [currentUser, task] = await Promise.all([
          ctx.getCurrentUser(),
          TaskService.getTaskById(taskId),
        ]);
        if (!task) throw new Error(`Task '${taskId}' not found.`);
        await resolveTeamAndVerifyAccess(task.teamId, currentUser.id, "member");

        const comment = await TaskService.createTaskComment({
          taskId: task.id,
          userId: currentUser.id,
          content,
        });
        return formatToolSuccess({
          message: "Comment added successfully",
          comment,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "list_task_comments",
    {
      description: "List all discussion comments for a specific task.",
      inputSchema: listTaskCommentsSchema,
    },
    async ({ taskId }) => {
      try {
        ctx.assertScope("tasks.readonly");
        const [currentUser, task] = await Promise.all([
          ctx.getCurrentUser(),
          TaskService.getTaskById(taskId),
        ]);
        if (!task) throw new Error(`Task '${taskId}' not found.`);
        const [, comments] = await Promise.all([
          resolveTeamAndVerifyAccess(task.teamId, currentUser.id),
          TaskService.getTaskComments(task.id),
        ]);
        return formatToolSuccess({
          taskId: task.id,
          comments,
          count: comments.length,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );
}
