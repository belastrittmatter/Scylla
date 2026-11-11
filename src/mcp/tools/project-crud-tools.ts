import type { McpServer } from "@modelcontextprotocol/server";
import { TeamService } from "@/services/team/team-service";
import { ProjectService } from "@/services/project/project-service";
import { TaskService } from "@/services/task/task-service";
import type { McpToolContext } from "../types";
import {
  getProjectSchema,
  updateProjectSchema,
  deleteProjectSchema,
} from "../schemas/crud-schemas";
import {
  resolveTeamAndVerifyAccess,
  formatToolSuccess,
  formatToolError,
  verifyScope,
} from "./auth-helpers";
import { listProjectsSchema, createProjectSchema } from "../schemas";

export function registerProjectCrudTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  server.registerTool(
    "get_project",
    {
      description:
        "Retrieve project metadata by project ID (or slug) including task metrics.",
      inputSchema: getProjectSchema,
    },
    async ({ projectId, teamId }) => {
      try {
        ctx.assertScope("projects.readonly");
        const [currentUser, initialProj] = await Promise.all([
          ctx.getCurrentUser(),
          ProjectService.getProjectById(projectId),
        ]);
        let proj = initialProj;
        if (!proj && teamId) {
          const team = await resolveTeamAndVerifyAccess(teamId, currentUser.id);
          proj = await ProjectService.getProjectBySlug(team.id, projectId);
        }
        if (!proj) throw new Error(`Project '${projectId}' not found.`);

        const [, tasks] = await Promise.all([
          resolveTeamAndVerifyAccess(proj.teamId, currentUser.id),
          TaskService.listTasks({ projectId: proj.id, teamId: proj.teamId }),
        ]);
        const metrics = {
          totalTasks: tasks.length,
          todoTasks: tasks.filter((t) => t.status === "todo").length,
          inProgressTasks: tasks.filter((t) => t.status === "in_progress")
            .length,
          inReviewTasks: tasks.filter((t) => t.status === "in_review").length,
          doneTasks: tasks.filter((t) => t.status === "done").length,
          cancelledTasks: tasks.filter((t) => t.status === "cancelled").length,
        };

        return formatToolSuccess({ project: proj, metrics });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "update_project",
    {
      description: "Update project metadata, status, or accent color.",
      inputSchema: updateProjectSchema,
    },
    async ({ projectId, name, slug, description, status, color }) => {
      try {
        ctx.assertScope("projects.manage");
        const [currentUser, proj] = await Promise.all([
          ctx.getCurrentUser(),
          ProjectService.getProjectById(projectId),
        ]);
        if (!proj) throw new Error(`Project '${projectId}' not found.`);
        await resolveTeamAndVerifyAccess(proj.teamId, currentUser.id, "admin");

        const updated = await ProjectService.updateProject(proj.id, {
          name,
          slug,
          description,
          status,
          color,
        });
        return formatToolSuccess({
          message: "Project updated successfully",
          project: updated,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "delete_project",
    {
      description: "Delete a project workspace by project ID.",
      inputSchema: deleteProjectSchema,
    },
    async ({ projectId }) => {
      try {
        ctx.assertScope("projects.delete");
        const [currentUser, proj] = await Promise.all([
          ctx.getCurrentUser(),
          ProjectService.getProjectById(projectId),
        ]);
        if (!proj) throw new Error(`Project '${projectId}' not found.`);
        await resolveTeamAndVerifyAccess(proj.teamId, currentUser.id, "admin");

        await ProjectService.deleteProject(proj.id);
        return formatToolSuccess({
          message: `Project '${proj.name}' deleted successfully`,
          projectId: proj.id,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // list_projects
  server.registerTool(
    "list_projects",
    {
      description: "List projects within a team, filterable by status.",
      inputSchema: listProjectsSchema,
    },
    async ({ teamId, status }) => {
      const scopeErr = verifyScope(ctx, "projects.readonly");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const team = await resolveTeamAndVerifyAccess(teamId, currentUser.id);

      const projects = await ProjectService.listProjectsByTeam(team.id, {
        status,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                team: { id: team.id, name: team.name, slug: team.slug },
                projects: projects.map((p) => ({
                  id: p.id,
                  name: p.name,
                  slug: p.slug,
                  description: p.description,
                  status: p.status,
                  color: p.color,
                  createdAt: p.createdAt,
                })),
                count: projects.length,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // create_project
  server.registerTool(
    "create_project",
    {
      description: "Create a new project scoped to a team.",
      inputSchema: createProjectSchema,
    },
    async ({ teamId, name, description, status, color }) => {
      const scopeErr = verifyScope(ctx, "projects.manage");
      if (scopeErr) return scopeErr;

      const currentUser = await ctx.getCurrentUser();
      const team = await resolveTeamAndVerifyAccess(
        teamId,
        currentUser.id,
        "admin",
      );

      const project = await ProjectService.createProject({
        teamId: team.id,
        name,
        description,
        status,
        color,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                message: "Project created successfully",
                project: {
                  id: project.id,
                  name: project.name,
                  slug: project.slug,
                  teamId: project.teamId,
                  status: project.status,
                  description: project.description,
                  color: project.color,
                  createdAt: project.createdAt,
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
