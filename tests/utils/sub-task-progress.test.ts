import { describe, expect, test } from "bun:test";
import {
  splitSubTasks,
  withSubTaskProgress,
} from "../../src/components/tasks/task-selectors";
import { moveTaskInList } from "../../src/components/tasks/task-move";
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
