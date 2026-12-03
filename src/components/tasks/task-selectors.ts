import { canMutateTasks } from "@/services/task/task-permissions";
import type { WorkspaceTeamMember } from "@/services/task/workspace-types";
import { TASK_FORM_STATUSES } from "./task-types";
import type { TaskItem, TaskStatus, Team } from "./task-types";

export type TaskScope = "me" | "team";

export interface SelectScopedTasksArgs {
  tasks: TaskItem[];
  scope: TaskScope;
  userId?: string | null;
  teamId?: string | null;
  projectId?: string | null;
}

export function selectScopedTasks({
  tasks,
  scope,
  userId,
  teamId,
  projectId,
}: SelectScopedTasksArgs): TaskItem[] {
  if (scope === "me") {
    return userId ? tasks.filter((t) => t.assigneeId === userId) : [];
  }
  if (!teamId) return [];
  // No project = all projects of the team.
  return tasks.filter(
    (t) => t.teamId === teamId && (!projectId || t.projectId === projectId),
  );
}

/** Me (list-first) hides finished work until the user picks a status explicitly. */
export function hideClosedTasks(
  tasks: TaskItem[],
  statusFilter: TaskStatus | "all",
): TaskItem[] {
  if (statusFilter !== "all") return tasks;
  return tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
}

export type DeadlineBucket =
  "overdue" | "today" | "upcoming7" | "later" | "no_date";

/** Local-time buckets: overdue < today, today, next 7 days, later. */
export function getDeadlineBucket(
  dueDate: Date | string | null | undefined,
  now: Date = new Date(),
): DeadlineBucket {
  if (!dueDate) return "no_date";
  const day = (offset: number) =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset,
    ).getTime();
  const due = new Date(dueDate).getTime();
  if (due < day(0)) return "overdue";
  if (due < day(1)) return "today";
  return due < day(8) ? "upcoming7" : "later";
}

export interface TaskListGroup {
  id: string;
  label: string;
  tasks: TaskItem[];
  destructive: boolean;
}

const DEADLINE_GROUPS: Array<{ id: DeadlineBucket; label: string }> = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming7", label: "Next 7 days" },
  { id: "later", label: "Later" },
  { id: "no_date", label: "No date" },
];

const dueTime = (t: TaskItem) =>
  t.dueDate ? new Date(t.dueDate).getTime() : Infinity;

/** Non-empty list groups (by deadline or workflow status), each sorted by due date. */
export function groupTasksForList(
  tasks: TaskItem[],
  by: "deadline" | "status",
  now: Date = new Date(),
): TaskListGroup[] {
  const sorted = [...tasks].sort((a, b) => dueTime(a) - dueTime(b));
  const groups =
    by === "deadline"
      ? DEADLINE_GROUPS.map((g) => ({
          ...g,
          tasks: sorted.filter(
            (t) => getDeadlineBucket(t.dueDate, now) === g.id,
          ),
        }))
      : TASK_FORM_STATUSES.map((s) => ({
          id: s.value,
          label: s.label,
          tasks: sorted.filter((t) => t.status === s.value),
        }));
  return groups
    .filter((g) => g.tasks.length > 0)
    .map((g) => ({ ...g, destructive: g.id === "overdue" }));
}

/** Client mirror of the server task write rule (create, edit, move, comment, delete); the API still enforces it. */
export function makeCanEditTask(
  teams: readonly Pick<Team, "id" | "ownerId">[],
  members: readonly WorkspaceTeamMember[],
  userId?: string | null,
): (task: Pick<TaskItem, "teamId">) => boolean {
  return (task) =>
    Boolean(userId) &&
    canMutateTasks({
      role: members.find((m) => m.teamId === task.teamId && m.userId === userId)
        ?.role,
      isTeamOwner: teams.find((t) => t.id === task.teamId)?.ownerId === userId,
    });
}

/** Sub-tasks whose parent is in `tasks` move under it (oldest first); the rest (incl. orphaned sub-tasks) stay roots. */
export function splitSubTasks(tasks: TaskItem[]): {
  roots: TaskItem[];
  childrenOf: Map<string, TaskItem[]>;
} {
  const ids = new Set(tasks.map((t) => t.id));
  const roots: TaskItem[] = [];
  const childrenOf = new Map<string, TaskItem[]>();
  for (const t of tasks) {
    if (!t.parentTaskId || !ids.has(t.parentTaskId)) {
      roots.push(t);
      continue;
    }
    childrenOf.set(t.parentTaskId, [
      ...(childrenOf.get(t.parentTaskId) ?? []),
      t,
    ]);
  }
  // Creation order, so a status change (which re-appends to the list) never reorders siblings.
  const created = (t: TaskItem) => new Date(t.createdAt).getTime();
  childrenOf.forEach((c) => c.sort((a, b) => created(a) - created(b)));
  return { roots, childrenOf };
}

/** Ids a group's "select all" covers: its rows plus the sub-task rows nested under them. */
export function groupRowIds(
  roots: TaskItem[],
  childrenOf: ReadonlyMap<string, TaskItem[]>,
  include: (t: TaskItem) => boolean,
): string[] {
  return roots
    .flatMap((t) => [t, ...(childrenOf.get(t.id) ?? [])])
    .filter(include)
    .map((t) => t.id);
}

/** Recomputes each parent's sub-task progress from the list, so optimistic moves/deletes stay in sync. */
export function withSubTaskProgress(tasks: TaskItem[]): TaskItem[] {
  const progress = new Map<string, { total: number; resolved: number }>();
  for (const t of tasks) {
    if (!t.parentTaskId) continue;
    const p = progress.get(t.parentTaskId) ?? { total: 0, resolved: 0 };
    p.total += 1;
    if (t.status === "done" || t.status === "cancelled") p.resolved += 1;
    progress.set(t.parentTaskId, p);
  }
  return tasks.map((t) => ({ ...t, subTaskProgress: progress.get(t.id) }));
}
