"use client";

import * as React from "react";
import { toast } from "sonner";
import { updateTaskAction, createTaskAction } from "@/actions";
import { getPersonInitials } from "@/lib/format-person-name";
import { withStatus } from "./task-move";
import {
  buildTaskSavePayload,
  createDraftTask,
  isPendingTask,
} from "./task-utils";
import type {
  Project,
  TaskDraftDates,
  TaskItem,
  TaskStatus,
  TaskUser,
} from "./task-types";

type UseTaskEditorArgs = {
  projects: Project[];
  users: TaskUser[];
  sessionUser?: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
  } | null;
  setTasks: React.Dispatch<React.SetStateAction<TaskItem[]>>;
};

function toTaskUser(user: NonNullable<UseTaskEditorArgs["sessionUser"]>) {
  const name = user.name || "Me";
  return {
    id: user.id,
    name,
    email: user.email || "",
    avatarUrl: user.image || undefined,
    role: "member",
    initials: user.name ? getPersonInitials(name) : "ME",
  };
}

export type TaskEditor = {
  selectedTask: TaskItem | null;
  isDrawerOpen: boolean;
  openTask: (task: TaskItem) => void;
  openDraft: (
    status: TaskStatus,
    teamId: string,
    projectId: string,
    dates?: TaskDraftDates,
  ) => void;
  /** Resolves the persisted task, or null on failure. */
  saveTask: (item: TaskItem) => Promise<TaskItem | null>;
  closeDrawer: () => void;
};

/** Drawer state plus create/update persistence for a single task. */
export function useTaskEditor({
  projects,
  users,
  sessionUser,
  setTasks,
}: UseTaskEditorArgs): TaskEditor {
  const [selectedTask, setSelectedTask] = React.useState<TaskItem | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);

  const openTask = React.useCallback((task: TaskItem) => {
    // Its temporary id would make save/comment/delete fail; it opens once the create resolves.
    if (isPendingTask(task)) return;
    setSelectedTask(task);
    setIsDrawerOpen(true);
  }, []);

  const openDraft = (
    status: TaskStatus,
    teamId: string,
    projectId: string,
    dates?: TaskDraftDates,
  ) => {
    const currentUser =
      users.find((u) => u.id === sessionUser?.id) ||
      (sessionUser ? toTaskUser(sessionUser) : users[0] || null);
    const project = projects.find((p) => p.id === projectId) || null;
    openTask(
      createDraftTask(
        status,
        teamId,
        sessionUser?.id || users[0]?.id || "",
        project,
        currentUser,
        dates,
      ),
    );
  };

  /** Resolves the persisted task; on failure toasts and resolves null (drawer stays open). */
  const saveTask = async (item: TaskItem): Promise<TaskItem | null> => {
    const payload = buildTaskSavePayload(item);
    const isDraft = item.id.startsWith("draft-");
    try {
      const res = isDraft
        ? await createTaskAction(payload)
        : await updateTaskAction(item.id, payload);
      if (!res.success) {
        toast.error(res.error ?? "Failed to save task");
        return null;
      }
      if (isDraft && res.data) {
        const created = res.data;
        const proj = projects.find((p) => p.id === created.projectId) || null;
        const saved: TaskItem = {
          ...created,
          assignee: item.assignee,
          creator: null,
          project: proj,
          totalSpentSeconds: 0,
          activeSessionStartedAt:
            item.status === "in_progress" ? new Date().toISOString() : null,
        };
        setTasks((prev) => [saved, ...prev]);
        return saved;
      } else if (!isDraft) {
        setTasks((prev) =>
          prev.map((t) => {
            if (t.id !== item.id) return t;
            const { totalSpentSeconds, activeSessionStartedAt } = withStatus(
              t,
              item.status as TaskStatus,
            );
            return { ...item, totalSpentSeconds, activeSessionStartedAt };
          }),
        );
      }
      return item;
    } catch {
      toast.error("Failed to save task");
      return null;
    }
  };

  return {
    selectedTask,
    isDrawerOpen,
    openTask,
    openDraft,
    saveTask,
    closeDrawer: () => setIsDrawerOpen(false),
  };
}
