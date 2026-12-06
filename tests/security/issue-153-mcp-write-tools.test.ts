import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  spyOn,
} from "bun:test";
import { DrizzleQueryError } from "drizzle-orm";
import { inArray } from "drizzle-orm";
import { db, user, task } from "@/db";
import { eq } from "drizzle-orm";
import { connectMcpClient, mcpTools } from "../test-utils/mcp-client";
import { createMcpToolContext } from "@/mcp/context";
import * as idempotencyStore from "@/services/agent/mcp-idempotency";
import { TeamService } from "@/services/team/team-service";
import { ProjectService } from "@/services/project/project-service";
import { TaskService } from "@/services/task/task-service";
import type { TeamWithMembers } from "@/services/team/team-types";
import type { Project } from "@/db/schema";

const uid = Math.random().toString(36).slice(2, 8);
const ids = {
  owner: `usr_153_owner_${uid}`,
  samA: `usr_153_sama_${uid}`,
  samB: `usr_153_samb_${uid}`,
  viewer: `usr_153_viewer_${uid}`,
  outsider: `usr_153_out_${uid}`,
};
const email = (k: string) => `${k}_${uid}@issue153.example.com`;

let team: TeamWithMembers;
let project: Project;
const spies: { mockRestore: () => void }[] = [];

beforeAll(async () => {
  const now = new Date();
  await db.insert(user).values([
    {
      id: ids.owner,
      email: email("owner"),
      name: `Owner ${uid}`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ids.samA,
      email: email("sama"),
      name: `Sam${uid} Alpha`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ids.samB,
      email: email("samb"),
      name: `Sam${uid} Beta`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ids.viewer,
      email: email("viewer"),
      name: `Viewer ${uid}`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ids.outsider,
      email: email("out"),
      name: `Outsider ${uid}`,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  const created = await TeamService.createTeam({
    name: `Team 153 ${uid}`,
    ownerId: ids.owner,
  });
  await TeamService.addTeamMember({
    teamId: created.id,
    userId: ids.samA,
    role: "member",
  });
  await TeamService.addTeamMember({
    teamId: created.id,
    userId: ids.samB,
    role: "member",
  });
  await TeamService.addTeamMember({
    teamId: created.id,
    userId: ids.viewer,
    role: "viewer",
  });
  team = (await TeamService.getTeamById(created.id)) as TeamWithMembers;
  project = await ProjectService.createProject({
    teamId: team.id,
    name: `Proj 153 ${uid}`,
  });
});

afterEach(() => {
  while (spies.length) spies.pop()?.mockRestore();
});

afterAll(async () => {
  await TeamService.deleteTeam(team.id).catch(() => undefined);
  await db.delete(user).where(inArray(user.id, Object.values(ids)));
});

const ownerTools = () => mcpTools({ sub: ids.owner, scopes: ["*"] });
const text = (r: { content: { text: string }[] }) =>
  r.content.map((c) => c.text).join("\n");

describe("issue #153: one error wrapper, no raw internal text", () => {
  it("hides DB error text that a tool would otherwise rethrow", async () => {
    const t = await TaskService.createTask({
      teamId: team.id,
      title: "x",
      creatorId: ids.owner,
      status: "todo",
      priority: "medium",
      projectId: project.id,
    });
    spies.push(
      spyOn(TaskService, "updateTask").mockImplementation(() => {
        throw new DrizzleQueryError(
          'update "task" set "secret_column" = $1',
          ["p"],
          new Error("relation secret_table"),
        );
      }),
    );
    const res = await (
      await ownerTools()
    ).update_task({ taskId: t.id, title: "y" });
    expect(res.isError).toBe(true);
    expect(text(res)).not.toContain("secret");
    expect(text(res)).not.toContain('update "task"');
  });

  it("book_meeting hides Google's raw error body", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "secret-google-body",
            errors: [{ reason: "forbidden" }],
          },
        }),
        { status: 403 },
      )) as unknown as typeof fetch;
    try {
      const res = await (
        await ownerTools()
      ).book_meeting({
        summary: "Leak check",
        start: new Date(Date.UTC(2031, 0, 7, 10)).toISOString(),
        end: new Date(Date.UTC(2031, 0, 7, 11)).toISOString(),
        attendees: [],
      });
      expect(res.isError).toBe(true);
      expect(text(res)).not.toContain("secret-google-body");
      expect(text(res)).toContain("403");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("scope errors carry no top-level code/requiredScope fields", async () => {
    const { client } = await connectMcpClient({ sub: ids.owner, scopes: [] });
    const res = (await client.callTool({
      name: "create_task",
      arguments: { teamId: team.id, title: "x" },
    })) as Record<string, unknown>;
    expect(res.isError).toBe(true);
    expect(res).not.toHaveProperty("code");
    expect(res).not.toHaveProperty("requiredScope");
    const res2 = (await client.callTool({
      name: "create_team",
      arguments: { name: "x" },
    })) as Record<string, unknown>;
    expect(res2.isError).toBe(true);
    expect(res2).not.toHaveProperty("code");
    expect(res2).not.toHaveProperty("requiredScope");
  });
});

describe("issue #153: ambiguous names are never resolved to the first match", () => {
  it("resolveAttendeeEmail (book_meeting, add_team_member) lists candidates", async () => {
    const ctx = createMcpToolContext(ids.owner, ["*"]);
    const err = await ctx.resolveAttendeeEmail(`sam${uid}`).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toContain(email("sama"));
    expect(String(err)).toContain(email("samb"));
  });

  it("add_team_member returns candidates for an ambiguous name", async () => {
    const res = await (
      await ownerTools()
    ).add_team_member({ teamId: team.id, email: `sam${uid}` });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain(email("sama"));
    expect(text(res)).toContain(email("samb"));
  });

  it("create_task returns candidates for an ambiguous assignee", async () => {
    const res = await (
      await ownerTools()
    ).create_task({
      teamId: team.id,
      title: "amb",
      projectId: project.id,
      assigneeId: `sam${uid}`,
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain(email("sama"));
    expect(text(res)).toContain(email("samb"));
  });

  it("update_team_member_role returns candidates for an ambiguous name", async () => {
    const res = await (
      await ownerTools()
    ).update_team_member_role({
      teamId: team.id,
      userId: `sam${uid}`,
      role: "admin",
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain(email("sama"));
    const role = await TeamService.getUserRole(team.id, ids.samA);
    expect(role).toBe("member");
  });

  it("an exact email still resolves", async () => {
    const res = await (
      await ownerTools()
    ).create_task({
      teamId: team.id,
      title: "exact",
      projectId: project.id,
      assigneeId: email("sama"),
    });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(text(res)).task.assigneeId).toBe(ids.samA);
  });
});

describe("issue #153: create_task / update_task role and input checks", () => {
  it("a viewer is rejected early by create_task", async () => {
    const res = await (
      await mcpTools({ sub: ids.viewer, scopes: ["*"] })
    ).create_task({ teamId: team.id, title: "v", projectId: project.id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Member or higher role required");
  });

  it("a viewer is rejected early by update_task", async () => {
    const t = await TaskService.createTask({
      teamId: team.id,
      title: "vt",
      creatorId: ids.owner,
      status: "todo",
      priority: "medium",
      projectId: project.id,
    });
    const res = await (
      await mcpTools({ sub: ids.viewer, scopes: ["*"] })
    ).update_task({ taskId: t.id, title: "changed" });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Member or higher role required");
  });

  it("an invalid dueDate returns a clean error", async () => {
    const tools = await ownerTools();
    const res = await tools.create_task({
      teamId: team.id,
      title: "d",
      projectId: project.id,
      dueDate: "not-a-date",
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Invalid date format for dueDate");
  });

  it("assignee lookup does not reveal whether an email exists outside the team", async () => {
    const tools = await ownerTools();
    const existing = await tools.create_task({
      teamId: team.id,
      title: "l",
      projectId: project.id,
      assigneeId: email("out"),
    });
    const missing = await tools.create_task({
      teamId: team.id,
      title: "l",
      projectId: project.id,
      assigneeId: email("nobody"),
    });
    expect(existing.isError).toBe(true);
    expect(missing.isError).toBe(true);
    expect(text(existing).replace(email("out"), "X")).toBe(
      text(missing).replace(email("nobody"), "X"),
    );
  });
});

describe("issue #153: create tools are idempotent on retry", () => {
  it("every create tool accepts an idempotencyKey", async () => {
    const { client } = await connectMcpClient({
      sub: ids.owner,
      scopes: ["*"],
    });
    const { tools } = await client.listTools();
    for (const name of [
      "book_meeting",
      "create_task",
      "create_project",
      "create_team",
      "add_task_comment",
      "create_shareable_booking_link",
    ]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.inputSchema.properties).toHaveProperty("idempotencyKey");
    }
  });

  it("create_task with the same idempotencyKey creates one task", async () => {
    const tools = await ownerTools();
    const args = {
      teamId: team.id,
      title: `idem ${uid}`,
      projectId: project.id,
      idempotencyKey: `k-${uid}`,
    };
    const a = await tools.create_task(args);
    const b = await tools.create_task(args);
    expect(a.isError).toBeFalsy();
    expect(b.isError).toBeFalsy();
    expect(JSON.parse(text(b)).task.id).toBe(JSON.parse(text(a)).task.id);
    const rows = await db
      .select()
      .from(task)
      .where(eq(task.title, `idem ${uid}`));
    expect(rows).toHaveLength(1);
  });

  it("reusing an idempotencyKey with different arguments is rejected", async () => {
    const tools = await ownerTools();
    await tools.create_team({
      name: `Idem team ${uid}`,
      idempotencyKey: `t-${uid}`,
    });
    const res = await tools.create_team({
      name: `Other team ${uid}`,
      idempotencyKey: `t-${uid}`,
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("idempotencyKey");
  });

  it("idempotency keys are per user", async () => {
    const a = await (
      await ownerTools()
    ).add_task_comment({
      taskId: (
        await TaskService.createTask({
          teamId: team.id,
          title: "c",
          creatorId: ids.owner,
          status: "todo",
          priority: "medium",
          projectId: project.id,
        })
      ).id,
      content: "hi",
      idempotencyKey: `c-${uid}`,
    });
    expect(a.isError).toBeFalsy();
    const other = await (
      await mcpTools({ sub: ids.samA, scopes: ["*"] })
    ).create_team({ name: `Sam team ${uid}`, idempotencyKey: `c-${uid}` });
    expect(other.isError).toBeFalsy();
  });
});

describe("issue #153 review follow-ups", () => {
  it("a failing idempotency save still returns the tool result", async () => {
    spies.push(
      spyOn(idempotencyStore, "saveIdempotentResult").mockRejectedValue(
        new Error("db down"),
      ),
    );
    const res = await (
      await ownerTools()
    ).create_team({ name: `Save fail ${uid}`, idempotencyKey: `sf-${uid}` });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(text(res)).team.name).toBe(`Save fail ${uid}`);
  });

  it("a replay is refused once the agent lost the tool's scope", async () => {
    const args = { name: `Scope replay ${uid}`, idempotencyKey: `sr-${uid}` };
    const first = await (await ownerTools()).create_team(args);
    expect(first.isError).toBeFalsy();
    const replay = await (
      await mcpTools({ sub: ids.owner, scopes: ["tasks.write"] })
    ).create_team(args);
    expect(replay.isError).toBe(true);
    expect(replay.structuredContent?.code).toBe("insufficient_scope");
  });

  it("update_task on another team's task looks like a missing task", async () => {
    const t = await TaskService.createTask({
      teamId: team.id,
      title: "hidden",
      creatorId: ids.owner,
      status: "todo",
      priority: "medium",
      projectId: project.id,
    });
    const tools = await mcpTools({ sub: ids.outsider, scopes: ["*"] });
    const other = await tools.update_task({ taskId: t.id, title: "x" });
    const missing = await tools.update_task({
      taskId: "no-such-task",
      title: "x",
    });
    expect(other.isError).toBe(true);
    expect(text(other)).not.toContain(team.id);
    expect(text(other).replace(t.id, "X")).toBe(
      text(missing).replace("no-such-task", "X"),
    );
  });

  it("a short substring never resolves to a single person", async () => {
    const res = await (
      await ownerTools()
    ).create_task({
      teamId: team.id,
      title: "short",
      projectId: project.id,
      assigneeId: "vi",
    });
    expect(res.isError).toBe(true);
    const ctx = createMcpToolContext(ids.owner, ["*"]);
    expect(await ctx.resolveAttendeeEmail("vi")).not.toBe(email("viewer"));
  });

  it("an exact full name still resolves", async () => {
    const res = await (
      await ownerTools()
    ).create_task({
      teamId: team.id,
      title: "full name",
      projectId: project.id,
      assigneeId: `Viewer ${uid}`,
    });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(text(res)).task.assigneeId).toBe(ids.viewer);
  });
});
