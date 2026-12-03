import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { user, taskTimeSession } from "@/db/schema";
import { TeamService } from "@/services/team/team-service";
import { TaskService } from "@/services/task/task-service";
import { TaskSessionService } from "@/services/task/task-session-service";

describe("TaskSessionService.getSessionStats", () => {
  test("returns an empty map for no task ids", async () => {
    const stats = await TaskSessionService.getSessionStats([]);
    expect(stats.size).toBe(0);
  });

  test("sums closed sessions and reports the active session start", async () => {
    const [u] = await db
      .insert(user)
      .values({
        id: crypto.randomUUID(),
        name: "Stats Worker",
        email: `stats-${crypto.randomUUID()}@example.com`,
      })
      .returning();
    const team = await TeamService.createTeam({
      name: `Stats Team ${Date.now()}`,
      ownerId: u.id,
    });
    const t = await TaskService.createTask({
      title: "Stats task",
      teamId: team.id,
      creatorId: u.id,
      status: "todo",
      priority: "medium",
    });
    const idle = await TaskService.createTask({
      title: "Idle task",
      teamId: team.id,
      creatorId: u.id,
      status: "todo",
      priority: "medium",
    });

    const startedClosed = new Date("2026-01-01T10:00:00.000Z");
    await db.insert(taskTimeSession).values({
      taskId: t.id,
      userId: u.id,
      startedAt: startedClosed,
      endedAt: new Date("2026-01-01T10:02:00.000Z"),
      durationSeconds: 120,
    });
    const activeStart = new Date("2026-01-02T08:30:00.000Z");
    await db.insert(taskTimeSession).values({
      taskId: t.id,
      userId: u.id,
      startedAt: activeStart,
    });

    const stats = await TaskService.getSessionStats([t.id, idle.id]);
    expect(stats.get(t.id)).toEqual({
      totalSpentSeconds: 120,
      activeSessionStartedAt: activeStart.toISOString(),
    });
    expect(stats.has(idle.id)).toBe(false);

    await TeamService.deleteTeam(team.id);
    await db.delete(user).where(eq(user.id, u.id));
  });
});
