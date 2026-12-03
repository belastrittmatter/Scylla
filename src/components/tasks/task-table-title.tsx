"use client";

import * as React from "react";
import { CornerDownRight } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { SubTaskProgressChip } from "./sub-task-progress";
import { ParentTaskLink, SubTaskToggle } from "./sub-task-controls";
import { useTaskTree } from "./task-tree-context";
import type { TaskItem } from "./task-types";

interface TaskTableTitleProps {
  task: TaskItem;
  depth: 0 | 1;
  expanded?: boolean;
  onToggleExpand?: () => void;
  contextLabel?: string | null;
  onSelectTask: (task: TaskItem) => void;
}

/** Title cell: nesting marker, title, sub-task progress toggle, then parent or project label. */
export function TaskTableTitle({
  task,
  depth,
  expanded,
  onToggleExpand,
  contextLabel,
  onSelectTask,
}: TaskTableTitleProps) {
  // A sub-task shown at top level (parent filtered out) names its parent instead of the project.
  const parent = useTaskTree().parentOf(task);
  const orphanParent = depth === 0 ? parent : undefined;
  const progress = task.subTaskProgress;
  const isClosed = task.status === "done" || task.status === "cancelled";
  const project = contextLabel?.split(" · ").pop();

  return (
    <div className={cn("flex min-w-0 items-center gap-2", depth && "pl-4")}>
      {depth === 1 && (
        <CornerDownRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground/60"
        />
      )}
      {/* Real button for keyboard access; part of the row surface, so its click bubbles to the row. */}
      <button
        type="button"
        className={cn(
          "min-w-0 truncate text-left font-medium focus-visible:outline-2 focus-visible:outline-ring",
          isClosed && "text-muted-foreground",
        )}
      >
        {task.title}
      </button>
      {progress &&
        (onToggleExpand ? (
          <SubTaskToggle
            progress={progress}
            expanded={Boolean(expanded)}
            onToggle={onToggleExpand}
            className="text-xs"
          />
        ) : (
          <SubTaskProgressChip
            progress={progress}
            className="shrink-0 text-xs"
          />
        ))}
      {orphanParent ? (
        <ParentTaskLink
          parent={orphanParent}
          onOpen={onSelectTask}
          className="max-w-[40%] flex-none text-xs text-muted-foreground"
        />
      ) : (
        depth === 0 &&
        project && (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="min-w-0 max-w-[40%] shrink truncate text-xs text-muted-foreground" />
              }
            >
              {project}
            </TooltipTrigger>
            <TooltipContent>{contextLabel}</TooltipContent>
          </Tooltip>
        )
      )}
    </div>
  );
}
