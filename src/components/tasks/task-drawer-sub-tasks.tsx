"use client";

import * as React from "react";
import { toast } from "sonner";
import { CornerLeftUp, ListTree, Plus } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { isProgressComplete, progressLabel } from "./sub-task-progress";
import { StatusIcon } from "./task-status-icon";
import { useTaskTree } from "./task-tree-context";
import { isPendingTask } from "./task-utils";
import { TASK_FORM_STATUSES } from "./task-types";
import type { TaskItem, TaskStatus } from "./task-types";

export interface SubTaskActions {
  onOpenTask: (task: TaskItem) => void;
  onMoveTask: (taskId: string, status: TaskStatus) => void;
  onAddSubTask: (parent: TaskItem, title: string) => Promise<boolean>;
}

const isResolved = (t: TaskItem) =>
  t.status === "done" || t.status === "cancelled";
const statusLabel = (s: string) =>
  TASK_FORM_STATUSES.find((x) => x.value === s)?.label ?? s;

/** Breadcrumb back to the parent, shown at the top of a sub-task's drawer. */
export function TaskDrawerParentLink({
  task,
  onOpenTask,
}: {
  task: TaskItem;
  onOpenTask: (task: TaskItem) => void;
}) {
  const parent = useTaskTree().parentOf(task);
  if (!parent) return null;
  return (
    <button
      type="button"
      onClick={() => onOpenTask(parent)}
      className="-mt-2 flex min-w-0 items-center gap-1.5 self-start rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <CornerLeftUp aria-hidden className="size-3.5 shrink-0" />
      <span className="shrink-0">Sub-task of</span>
      <span className="truncate font-medium text-foreground">
        {parent.title}
      </span>
    </button>
  );
}

/** Asana/Jira-style child list: progress bar, resolve checkboxes, inline add. */
export function TaskDrawerSubTasks({
  task,
  readOnly,
  onOpenTask,
  onMoveTask,
  onAddSubTask,
}: SubTaskActions & { task: TaskItem; readOnly?: boolean }) {
  const subTasks = useTaskTree().subTasksOf(task);
  const [draft, setDraft] = React.useState("");
  const headingId = React.useId();
  const resolved = subTasks.filter(isResolved).length;
  const progress = { total: subTasks.length, resolved };
  const complete = isProgressComplete(progress);

  if (readOnly && subTasks.length === 0) return null;

  const toggle = (sub: TaskItem, done: boolean) => {
    onMoveTask(sub.id, done ? "done" : "todo");
    // Hint only; the parent's status is the user's call.
    if (done && resolved + 1 === subTasks.length) {
      toast.success("All sub-tasks resolved", {
        description: `Consider moving "${task.title}" to In Review or Done.`,
      });
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    // On failure, give the title back only if the user has not typed a new one meanwhile.
    void onAddSubTask(task, title).then(
      (ok) => !ok && setDraft((cur) => (cur === "" ? title : cur)),
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2.5 border-t border-border pt-4"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <ListTree aria-hidden className="size-4 text-muted-foreground" />
        <h3 id={headingId}>Sub-tasks</h3>
        {progress.total > 0 && (
          <span
            className={cn(
              "ml-auto text-xs font-normal tabular-nums",
              complete
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-muted-foreground",
            )}
          >
            {resolved}/{progress.total} done
          </span>
        )}
      </div>

      {progress.total > 0 && (
        <Progress
          value={(resolved / progress.total) * 100}
          aria-label={progressLabel(progress)}
          indicatorClassName={complete ? "bg-emerald-500" : "bg-blue-500"}
        />
      )}

      {subTasks.length > 0 && (
        <ul className="-mx-2 flex flex-col">
          {subTasks.map((sub) => (
            <li
              key={sub.id}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60"
            >
              <Checkbox
                checked={isResolved(sub)}
                disabled={readOnly || isPendingTask(sub)}
                onCheckedChange={(on) => toggle(sub, on)}
                aria-label={`Mark "${sub.title}" as ${isResolved(sub) ? "not done" : "done"}`}
              />
              <button
                type="button"
                disabled={isPendingTask(sub)}
                onClick={() => onOpenTask(sub)}
                className={cn(
                  "min-w-0 flex-1 truncate rounded-sm text-left text-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60",
                  isResolved(sub) && "text-muted-foreground line-through",
                )}
              >
                {sub.title}
              </button>
              <span title={statusLabel(sub.status)} className="flex">
                <StatusIcon status={sub.status as TaskStatus} />
                <span className="sr-only">{statusLabel(sub.status)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {!readOnly && (
        <form onSubmit={add} className="relative">
          <Plus
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add sub-task, press Enter"
            aria-label="New sub-task title"
            maxLength={200}
            className="h-8 pl-8 text-sm"
          />
        </form>
      )}
    </section>
  );
}
