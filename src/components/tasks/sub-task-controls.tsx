"use client";

import * as React from "react";
import { toast } from "sonner";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { SubTaskProgressChip, progressLabel } from "./sub-task-progress";
import { controlHover, taskControl } from "./task-control";
import { StatusIcon } from "./task-status-icon";
import { isPendingTask } from "./task-utils";
import { TASK_FORM_STATUSES } from "./task-types";
import type { TaskItem, TaskStatus } from "./task-types";

export const isResolved = (t: TaskItem) =>
  t.status === "done" || t.status === "cancelled";

export const statusLabel = (s: string) =>
  TASK_FORM_STATUSES.find((x) => x.value === s)?.label ?? s;

/** Resolve/unresolve a sub-task; hints (never forces) moving the parent once all are resolved. */
export function toggleSubTask(
  parent: TaskItem,
  siblings: TaskItem[],
  sub: TaskItem,
  done: boolean,
  onMoveTask: (taskId: string, status: TaskStatus) => void,
) {
  onMoveTask(sub.id, done ? "done" : "todo");
  const others = siblings.filter((s) => s.id !== sub.id);
  if (done && others.every(isResolved)) {
    toast.success("All sub-tasks resolved", {
      description: `Consider moving "${parent.title}" to In Review or Done.`,
    });
  }
}

/**
 * Status icon on a sub-task row that also resolves/unresolves it, like the row's checkbox.
 * Pointer shortcut only: the checkbox stays the keyboard/screen-reader control.
 */
export function SubTaskStatusButton({
  sub,
  onToggle,
}: {
  sub: TaskItem;
  /** Omitted renders the icon read-only. */
  onToggle?: (done: boolean) => void;
}) {
  const label = statusLabel(sub.status);
  if (!onToggle || isPendingTask(sub)) {
    return (
      <span title={label} className="flex">
        <StatusIcon status={sub.status as TaskStatus} />
      </span>
    );
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      title={`${label} · click to mark ${isResolved(sub) ? "not done" : "done"}`}
      onClick={() => onToggle(!isResolved(sub))}
      className="flex cursor-pointer rounded-full hover:bg-muted hover:ring-2 hover:ring-muted"
    >
      <StatusIcon status={sub.status as TaskStatus} />
    </button>
  );
}

/** "↳ Parent" breadcrumb on a sub-task card/row, in place of the project label. */
export function ParentTaskLink({
  parent,
  onOpen,
  className,
}: {
  parent: TaskItem;
  onOpen?: (task: TaskItem) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      {...taskControl}
      title={`Open parent: ${parent.title}`}
      aria-label={`Sub-task of ${parent.title}. Open parent`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(parent);
      }}
      className={cn(
        "-mx-1 flex min-w-0 flex-1 items-center gap-1 px-1",
        controlHover,
        className,
      )}
    >
      <CornerDownRight aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{parent.title}</span>
    </button>
  );
}

/** Progress chip that expands the sub-task list (Jira/ClickUp style). */
export function SubTaskToggle({
  progress,
  expanded,
  onToggle,
  controls,
  className,
}: {
  progress: NonNullable<TaskItem["subTaskProgress"]>;
  expanded: boolean;
  onToggle: () => void;
  controls?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      {...taskControl}
      title={`${expanded ? "Hide" : "Show"} sub-tasks`}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-label={`${progressLabel(progress)}. ${expanded ? "Hide" : "Show"} sub-tasks`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "flex shrink-0 items-center gap-0.5 px-1",
        controlHover,
        className,
      )}
    >
      <SubTaskProgressChip progress={progress} />
      <ChevronRight
        aria-hidden
        className={cn(
          "size-3 text-muted-foreground transition-transform",
          expanded && "rotate-90",
        )}
      />
    </button>
  );
}

/** Sub-task rows on a card: checkbox resolves, title opens that sub-task (same as the drawer). */
export function SubTaskInlineList({
  id,
  parent,
  subTasks,
  onOpen,
  onMoveTask,
}: {
  id: string;
  parent: TaskItem;
  subTasks: TaskItem[];
  onOpen?: (task: TaskItem) => void;
  /** Omitted renders the checkboxes read-only. */
  onMoveTask?: (taskId: string, status: TaskStatus) => void;
}) {
  return (
    <ul
      id={id}
      aria-label="Sub-tasks"
      className="mt-2.5 flex flex-col gap-0.5 border-t pt-2"
    >
      {subTasks.map((s) => (
        <li
          key={s.id}
          {...taskControl}
          onClick={(e) => e.stopPropagation()}
          className="-mx-1 flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-muted"
        >
          <Checkbox
            checked={isResolved(s)}
            disabled={!onMoveTask || isPendingTask(s)}
            onCheckedChange={(on) =>
              onMoveTask && toggleSubTask(parent, subTasks, s, on, onMoveTask)
            }
            aria-label={`Mark "${s.title}" as ${isResolved(s) ? "not done" : "done"}`}
            className="size-3.5"
          />
          <button
            type="button"
            title={`Open sub-task: ${s.title}`}
            disabled={isPendingTask(s)}
            onClick={() => onOpen?.(s)}
            className={cn(
              "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:no-underline",
              isResolved(s)
                ? "text-muted-foreground line-through"
                : "text-foreground",
            )}
          >
            <span className="sr-only">{statusLabel(s.status)}:</span>
            <span className="truncate">{s.title}</span>
          </button>
          <SubTaskStatusButton
            sub={s}
            onToggle={
              onMoveTask &&
              ((done) => toggleSubTask(parent, subTasks, s, done, onMoveTask))
            }
          />
        </li>
      ))}
    </ul>
  );
}
