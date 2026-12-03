"use client";

import * as React from "react";
import { toast } from "sonner";
import { updateTaskStatusAction } from "@/actions";
import { apiClient } from "@/lib/api-client";
import { moveTaskInList } from "./task-move";
import { createDraftTask, restoreFailedTasks } from "./task-utils";
import type { TaskItem, TaskStatus } from "./task-types";

/** Optimistic move; `beforeTaskId` is the global-list neighbour (null = end of column). */
export type MoveTask = (
  taskId: string,
  status: TaskStatus,
  beforeTaskId?: string | null,
) => void;

export function useTaskBoardState(
  tasks: TaskItem[],
  setTasks: React.Dispatch<React.SetStateAction<TaskItem[]>>,
) {
  const handleMoveTask: MoveTask = (taskId, status, beforeTaskId) => {
    const previous = tasks;
    setTasks(moveTaskInList(tasks, taskId, status, beforeTaskId));
    const rollback = (message?: string) => {
      // Only undo this move; rows added or changed meanwhile (e.g. a new sub-task) survive.
      setTasks((cur) => restoreFailedTasks(cur, previous, new Set([taskId])));
      toast.error(message ?? "Failed to move task");
    };
    updateTaskStatusAction(taskId, status)
      .then((res) => {
        if (!res.success) rollback(res.error);
      })
      .catch(() => rollback());
  };

  /** Optimistic bulk delete; resolves true only if every delete succeeded. */
  const handleDeleteTasks = async (ids: string[]): Promise<boolean> => {
    const snapshot = tasks;
    const gone = new Set(ids);
    setTasks(tasks.filter((t) => !gone.has(t.id)));
    const results = await Promise.allSettled(
      ids.map((id) => apiClient.tasks.delete(id)),
    );
    const failed = new Set<string>();
    let message = "Failed to delete task";
    results.forEach((r, i) => {
      if (r.status === "fulfilled") return;
      failed.add(ids[i]);
      if (r.reason instanceof Error) message = r.reason.message;
    });
    if (failed.size === 0) return true;
    setTasks((cur) => restoreFailedTasks(cur, snapshot, failed));
    toast.error(message);
    return false;
  };

  /** Optimistic sub-task create: a `pending-` row shows at once and is swapped for the saved task. */
  const handleCreateSubTask = async (
    parent: TaskItem,
    title: string,
  ): Promise<boolean> => {
    const pending: TaskItem = {
      ...createDraftTask("todo", parent.teamId, "", parent.project ?? null),
      id: `pending-${Date.now()}`,
      title,
      parentTaskId: parent.id,
    };
    setTasks((cur) => [...cur, pending]);
    try {
      const created = await apiClient.tasks.create({
        title,
        teamId: parent.teamId,
        projectId: parent.projectId ?? undefined,
        parentTaskId: parent.id,
      });
      setTasks((cur) =>
        cur.map((t) => (t.id === pending.id ? { ...pending, ...created } : t)),
      );
      return true;
    } catch (err) {
      setTasks((cur) => cur.filter((t) => t.id !== pending.id));
      toast.error(
        err instanceof Error ? err.message : "Failed to add sub-task",
      );
      return false;
    }
  };

  return { handleMoveTask, handleDeleteTasks, handleCreateSubTask };
}
