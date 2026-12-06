import type { McpServer } from "@modelcontextprotocol/server";
import { ProjectService } from "@/services/project/project-service";
import {
  SubTaskDepthError,
  TaskService,
  TaskDateRangeError,
} from "@/services/task/task-service";
import { createTaskSchema, updateTaskSchema } from "../schemas";
import type { McpToolContext } from "../types";
import {
  resolveProject,
  resolveTeamAndVerifyAccess,
  resolveUserId,
  verifyScope,
  formatToolError,
} from "./auth-helpers";
import { loadTaskExtras, parseAndValidateDate } from "./task-tool-helpers";

export function registerTaskWriteTools(server: McpServer, ctx: McpToolContext) {
  // create_task
  server.registerTool(
    "create_task",
    {
      description:
        "Create a task with title, description, status, assignee, optional start date, deadline, and required project ID or slug (returns available project options if not specified). Pass parentTaskId to create a sub-task (one nesting level).",
      inputSchema: createTaskSchema,
    },
    async ({
      teamId,
      title,
      description,
      status,
      priority,
      projectId,
      parentTaskId,
      assigneeId,
      dueDate,
      startDate,
      estimatedMinutes,
    }) => {
      const scopeErr = verifyScope(ctx, "tasks.write");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const team = await resolveTeamAndVerifyAccess(teamId, currentUser.id);

      // Project ID is required. If user did not provide a project, return available project options for selection.
      if (!projectId || !projectId.trim()) {
        const teamProjects = await ProjectService.listProjectsByTeam(team.id);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  requiresProjectSelection: true,
                  error: "Project ID is required to create a task.",
                  message:
                    teamProjects.length > 0
                      ? `Project is required. Please select one of the following available projects in team '${team.name}' to create this task:`
                      : `Project is required to create a task, but no projects exist in team '${team.name}'. Please create a project first using create_project.`,
                  projects: teamProjects.map((p) => ({
                    id: p.id,
                    name: p.name,
                    slug: p.slug,
                    status: p.status,
                    color: p.color,
                  })),
                  count: teamProjects.length,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const [resolvedProject, resolvedAssigneeId] = await Promise.all([
        resolveProject(projectId, currentUser.id, team.id),
        assigneeId
          ? resolveUserId(assigneeId, currentUser.id, ctx)
          : Promise.resolve(null),
      ]);
      if (!resolvedProject || resolvedProject.teamId !== team.id) {
        throw new Error(
          `Project '${projectId}' not found in team '${team.name}'.`,
        );
      }

      if (assigneeId && !resolvedAssigneeId) {
        throw new Error(`Assignee '${assigneeId}' not found.`);
      }

      const parsedDueDate = parseAndValidateDate(dueDate, "dueDate");
      let parsedStartDate: Date | null | undefined;
      try {
        parsedStartDate = parseAndValidateDate(startDate, "startDate");
      } catch (err) {
        return formatToolError(err);
      }

      let newTask: Awaited<ReturnType<typeof TaskService.createTask>>;
      try {
        newTask = await TaskService.createTask({
          teamId: team.id,
          title,
          description,
          status,
          priority,
          projectId: resolvedProject.id,
          parentTaskId,
          creatorId: currentUser.id,
          assigneeId: resolvedAssigneeId,
          dueDate: parsedDueDate ?? undefined,
          startDate: parsedStartDate ?? undefined,
          estimatedMinutes: estimatedMinutes ?? 60,
        });
      } catch (err) {
        if (
          err instanceof TaskDateRangeError ||
          err instanceof SubTaskDepthError
        )
          return formatToolError(err);
        throw err;
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                message: "Task created successfully",
                task: {
                  id: newTask.id,
                  title: newTask.title,
                  description: newTask.description,
                  status: newTask.status,
                  priority: newTask.priority,
                  teamId: newTask.teamId,
                  projectId: newTask.projectId,
                  projectName: resolvedProject.name,
                  parentTaskId: newTask.parentTaskId,
                  creatorId: newTask.creatorId,
                  assigneeId: newTask.assigneeId,
                  dueDate: newTask.dueDate,
                  startDate: newTask.startDate,
                  position: newTask.position,
                  createdAt: newTask.createdAt,
                },
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // update_task
  server.registerTool(
    "update_task",
    {
      description:
        "Update a task's title, description, status, priority, project, assignee, dates or estimate. Moving a task to in_progress starts its work timer; moving it out stops the timer. Returns the task with its sub-task fields (parentTaskId, subTaskProgress).",
      inputSchema: updateTaskSchema,
      _meta: {
        ui: { visibility: ["model", "app"] },
      },
    },
    async ({
      taskId,
      title,
      description,
      status,
      priority,
      projectId,
      assigneeId,
      dueDate,
      startDate,
      estimatedMinutes,
    }) => {
      const scopeErr = verifyScope(ctx, "tasks.write");
      if (scopeErr) return scopeErr;

      const [currentUser, existingTask] = await Promise.all([
        ctx.getCurrentUser(),
        TaskService.getTaskById(taskId),
      ]);
      if (!existingTask) {
        throw new Error(`Task with ID '${taskId}' not found.`);
      }

      const [team, resolvedAssignee] = await Promise.all([
        resolveTeamAndVerifyAccess(existingTask.teamId, currentUser.id),
        assigneeId !== undefined && assigneeId !== null && assigneeId !== ""
          ? resolveUserId(assigneeId, currentUser.id, ctx)
          : Promise.resolve(undefined),
      ]);

      let resolvedAssigneeId: string | null | undefined = undefined;
      if (assigneeId !== undefined) {
        if (assigneeId === null || assigneeId === "") {
          resolvedAssigneeId = null;
        } else {
          if (!resolvedAssignee) {
            throw new Error(`Assignee '${assigneeId}' not found.`);
          }
          resolvedAssigneeId = resolvedAssignee;
        }
      }

      let resolvedProjectId: string | undefined = undefined;
      let resolvedProjectName: string | undefined = undefined;
      if (projectId !== undefined) {
        const trimmedProj = projectId ? projectId.trim() : "";
        if (
          !trimmedProj ||
          trimmedProj === "select" ||
          trimmedProj === "options"
        ) {
          const teamProjects = await ProjectService.listProjectsByTeam(team.id);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    requiresProjectSelection: true,
                    error:
                      "Project ID is required when updating or assigning a project.",
                    message:
                      teamProjects.length > 0
                        ? `Please select one of the following available projects in team '${team.name}' to assign to this task:`
                        : `No projects exist in team '${team.name}'. Please create a project first using create_project.`,
                    projects: teamProjects.map((p) => ({
                      id: p.id,
                      name: p.name,
                      slug: p.slug,
                      status: p.status,
                      color: p.color,
                    })),
                    count: teamProjects.length,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const projectObj = await resolveProject(
          trimmedProj,
          currentUser.id,
          existingTask.teamId,
        );
        if (!projectObj || projectObj.teamId !== existingTask.teamId) {
          throw new Error(`Project '${projectId}' not found in task's team.`);
        }
        resolvedProjectId = projectObj.id;
        resolvedProjectName = projectObj.name;
      }

      const parsedDueDate = parseAndValidateDate(dueDate, "dueDate");
      let parsedStartDate: Date | null | undefined;
      try {
        parsedStartDate = parseAndValidateDate(startDate, "startDate");
      } catch (err) {
        return formatToolError(err);
      }

      let updatedTask: Awaited<ReturnType<typeof TaskService.updateTask>>;
      try {
        updatedTask = await TaskService.updateTask(
          taskId,
          {
            title,
            description,
            status,
            priority,
            projectId: resolvedProjectId,
            assigneeId: resolvedAssigneeId,
            dueDate: parsedDueDate,
            startDate: parsedStartDate,
            estimatedMinutes,
          },
          currentUser.id,
        );
      } catch (err) {
        if (err instanceof TaskDateRangeError) return formatToolError(err);
        throw err;
      }
      const { subTaskFields } = await loadTaskExtras([updatedTask.id]);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                message: "Task updated successfully",
                task: {
                  id: updatedTask.id,
                  title: updatedTask.title,
                  description: updatedTask.description,
                  status: updatedTask.status,
                  priority: updatedTask.priority,
                  teamId: updatedTask.teamId,
                  projectId: updatedTask.projectId,
                  projectName: resolvedProjectName,
                  ...subTaskFields(updatedTask),
                  assigneeId: updatedTask.assigneeId,
                  dueDate: updatedTask.dueDate,
                  startDate: updatedTask.startDate,
                  updatedAt: updatedTask.updatedAt,
                },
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
