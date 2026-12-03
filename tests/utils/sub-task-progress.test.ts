import { describe, expect, test } from "bun:test";
import {
  groupRowIds,
  splitSubTasks,
  withSubTaskProgress,
} from "../../src/components/tasks/task-selectors";
import {
  isPendingTask,
  restoreFailedTasks,
} from "../../src/components/tasks/task-utils";
import { moveTaskInList } from "../../src/components/tasks/task-move";
import { toggleSubTask } from "../../src/components/tasks/sub-task-controls";
import type { TaskItem } from "../../src/components/tasks/task-types";

const mk = (id: string, status: string, parentTaskId: string | null = null) =>
  ({ id, title: id, status, parentTaskId }) as TaskItem;

const progressOf = (tasks: TaskItem[], id: string) =>
  withSubTaskProgress(tasks).find((t) => t.id === id)?.subTaskProgress;

describe("withSubTaskProgress", () => {
  const tasks = [
    mk("p", "in_progress"),
    mk("a", "done", "p"),
    mk("b", "cancelled", "p"),
    mk("c", "todo", "p"),
    mk("solo", "todo"),
  ];

  test("counts done and cancelled children as resolved", () => {
    expect(progressOf(tasks, "p")).toEqual({ total: 3, resolved: 2 });
    expect(progressOf(tasks, "solo")).toBeUndefined();
  });

  test("updates after an optimistic move without a refetch", () => {
    const moved = moveTaskInList(withSubTaskProgress(tasks), "c", "done");
    expect(progressOf(moved, "p")).toEqual({ total: 3, resolved: 3 });
  });

  test("drops a deleted child from the total", () => {
    expect(
      progressOf(
        tasks.filter((t) => t.id !== "c"),
        "p",
      ),
    ).toEqual({
      total: 2,
      resolved: 2,
    });
  });
});

describe("splitSubTasks", () => {
  const tasks = [
    mk("p", "todo"),
    mk("a", "done", "p"),
    mk("orphan", "todo", "hidden-parent"),
    mk("b", "todo", "p"),
    mk("solo", "todo"),
  ];

  test("nests children under a visible parent, oldest first", () => {
    const at = (t: TaskItem, iso: string) => ({
      ...t,
      createdAt: new Date(iso),
    });
    // A status move re-appends the child to the list; its slot must not change.
    const moved = [
      ...tasks.filter((t) => t.id !== "a"),
      at(tasks[1], "2026-01-01"),
    ].map((t) => (t.id === "b" ? at(t, "2026-01-02") : t));
    const { roots, childrenOf } = splitSubTasks(moved);
    expect(roots.map((t) => t.id)).toEqual(["p", "orphan", "solo"]);
    expect(childrenOf.get("p")?.map((t) => t.id)).toEqual(["a", "b"]);
  });

  test("keeps a sub-task as a root when its parent is not in the list", () => {
    const { childrenOf } = splitSubTasks(tasks);
    expect(childrenOf.has("hidden-parent")).toBe(false);
  });
});

describe("groupRowIds", () => {
  test("select-all covers nested sub-task rows, not just the group's roots", () => {
    const { roots, childrenOf } = splitSubTasks([
      mk("p", "todo"),
      mk("c1", "todo", "p"),
      mk("c2", "done", "p"),
      mk("solo", "todo"),
    ]);
    expect(groupRowIds(roots, childrenOf, () => true)).toEqual([
      "p",
      "c1",
      "c2",
      "solo",
    ]);
    expect(
      groupRowIds(roots, childrenOf, (t) => t.id !== "c2").includes("c2"),
    ).toBe(false);
  });
});

describe("isPendingTask", () => {
  test("flags optimistic sub-task rows only", () => {
    expect(isPendingTask({ id: "pending-123" })).toBe(true);
    expect(isPendingTask({ id: "draft-123" })).toBe(false);
    expect(isPendingTask({ id: "6f9b84a6" })).toBe(false);
  });
});

describe("failed move rollback", () => {
  test("restores only the moved task and keeps rows added meanwhile", () => {
    const before = [mk("p", "todo"), mk("a", "todo", "p")];
    const moved = moveTaskInList(before, "a", "done");
    const withNewSub = [...moved, mk("pending-1", "todo", "p")];
    const restored = restoreFailedTasks(withNewSub, before, new Set(["a"]));
    expect(restored.find((t) => t.id === "a")?.status).toBe("todo");
    expect(restored.some((t) => t.id === "pending-1")).toBe(true);
  });
});

describe("toggleSubTask", () => {
  test("card and drawer resolve the same way: done ↔ todo on that sub-task only", () => {
    const parent = mk("p", "in_progress");
    const subs = [mk("a", "done", "p"), mk("b", "todo", "p")];
    const moves: [string, string][] = [];
    const move = (id: string, status: string) => moves.push([id, status]);
    toggleSubTask(parent, subs, subs[1], true, move);
    toggleSubTask(parent, subs, subs[0], false, move);
    expect(moves).toEqual([
      ["b", "done"],
      ["a", "todo"],
    ]);
  });
});
