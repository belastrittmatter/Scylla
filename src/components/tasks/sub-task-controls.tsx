"use client";

import * as React from "react";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { SubTaskProgressChip, progressLabel } from "./sub-task-progress";
import { StatusIcon } from "./task-status-icon";
import { TASK_FORM_STATUSES } from "./task-types";
import type { TaskItem, TaskStatus } from "./task-types";

const statusLabel = (s: string) =>
  TASK_FORM_STATUSES.find((x) => x.value === s)?.label ?? s;

const isResolved = (t: TaskItem) =>
  t.status === "done" || t.status === "cancelled";

const linkClass =
  "rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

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
      title={parent.title}
      aria-label={`Sub-task of ${parent.title}. Open parent`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(parent);
      }}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1",
        linkClass,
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
      aria-expanded={expanded}
      aria-controls={controls}
      aria-label={`${progressLabel(progress)}. ${expanded ? "Hide" : "Show"} sub-tasks`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "flex shrink-0 items-center gap-0.5 px-1 hover:bg-muted",
        linkClass,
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

export function SubTaskInlineList({
  id,
  subTasks,
  onOpen,
}: {
  id: string;
  subTasks: TaskItem[];
  onOpen?: (task: TaskItem) => void;
}) {
  return (
    <ul
      id={id}
      aria-label="Sub-tasks"
      className="mt-2.5 flex flex-col gap-0.5 border-t pt-2"
    >
      {subTasks.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen?.(s);
            }}
            className="-mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <StatusIcon status={s.status as TaskStatus} />
            <span className="sr-only">{statusLabel(s.status)}:</span>
            <span
              className={cn(
                "truncate",
                isResolved(s)
                  ? "text-muted-foreground line-through"
                  : "text-foreground",
              )}
            >
              {s.title}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
