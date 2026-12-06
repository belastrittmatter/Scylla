import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { mcpTools, type McpToolCall } from "../test-utils/mcp-client";
import { db, user } from "@/db";
import { eq } from "drizzle-orm";
import { TeamService } from "@/services/team/team-service";
import { ProjectService } from "@/services/project/project-service";
import { TaskService } from "@/services/task/task-service";

type TaskOut = {
  id: string;
  parentTaskId?: string | null;
  subTaskProgress?: { total: number; resolved: number } | null;
};

describe("MCP task tools: slugs and sub-task fields (#152)", () => {
  const uid = Math.random().toString(36).substring(2, 8);
  const ownerId = `usr_mcp_gaps_${uid}`;
  const slug = `gaps-${uid}`;
  let teamId: string;
  let parentId: string;
  let childId: string;
  let tools: Record<string, McpToolCall>;

  const json = (res: { content: Array<{ text: string }> }) =>
    JSON.parse(res.content[0].text);
  const byId = (tasks: TaskOut[], id: string) => tasks.find((t) => t.id === id);

  beforeAll(async () => {
    await db.insert(user).values({
      id: ownerId,
      email: `mcp_gaps_${uid}@example.com`,
      name: "MCP Gaps Owner",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const team = await TeamService.createTeam({
      name: `MCP Gaps ${uid}`,
      ownerId,
    });
    teamId = team.id;
    const project = await ProjectService.createProject({
      teamId,
      name: "Gaps Project",
      slug,
    });
    const base = {
      teamId,
      projectId: project.id,
      creatorId: ownerId,
      assigneeId: ownerId,
      priority: "medium" as const,
    };
    const parent = await TaskService.createTask({
      ...base,
      title: "Parent",
      status: "todo",
    });
    parentId = parent.id;
    const child = await TaskService.createTask({
      ...base,
      title: "Child",
      status: "done",
      parentTaskId: parentId,
    });
    childId = child.id;
    await TaskService.createTask({
      ...base,
      title: "Child 2",
      status: "todo",
      parentTaskId: parentId,
    });
    tools = await mcpTools({ sub: ownerId, scopes: ["*"] });
  });

  afterAll(async () => {
    if (teamId) await TeamService.deleteTeam(teamId);
    await db.delete(user).where(eq(user.id, ownerId));
  });

  it("get_task_board resolves a project slug", async () => {
    const res = await tools.get_task_board({ teamId, projectId: slug });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent?.projectName).toBe("Gaps Project");
    expect((res.structuredContent?.tasks as TaskOut[]).length).toBe(3);
  });

  it("get_task_board includes parentTaskId and subTaskProgress", async () => {
    const res = await tools.get_task_board({ teamId });
    const tasks = res.structuredContent?.tasks as TaskOut[];
    expect(byId(tasks, parentId)?.subTaskProgress).toEqual({
      total: 2,
      resolved: 1,
    });
    expect(byId(tasks, childId)?.parentTaskId).toBe(parentId);
  });

  it("list_tasks resolves a project slug", async () => {
    const { tasks } = json(await tools.list_tasks({ projectId: slug }));
    expect(tasks.length).toBe(3);
  });

  it("list_tasks includes subTaskProgress", async () => {
    const { tasks } = json(await tools.list_tasks({ teamId }));
    expect(byId(tasks, parentId)?.subTaskProgress).toEqual({
      total: 2,
      resolved: 1,
    });
    expect(byId(tasks, childId)?.parentTaskId).toBe(parentId);
  });

  it("update_task returns parentTaskId and subTaskProgress", async () => {
    const child = json(
      await tools.update_task({ taskId: childId, priority: "high" }),
    ).task;
    expect(child.parentTaskId).toBe(parentId);
    const parent = json(
      await tools.update_task({ taskId: parentId, priority: "high" }),
    ).task;
    expect(parent.subTaskProgress).toEqual({ total: 2, resolved: 1 });
  });

  it("get_active_tasks includes parentTaskId and subTaskProgress", async () => {
    await tools.update_task({ taskId: parentId, status: "in_progress" });
    const { activeTasks } = json(await tools.get_active_tasks({ teamId }));
    expect(byId(activeTasks, parentId)?.parentTaskId).toBeNull();
    expect(byId(activeTasks, parentId)?.subTaskProgress).toEqual({
      total: 2,
      resolved: 1,
    });
  });
});
