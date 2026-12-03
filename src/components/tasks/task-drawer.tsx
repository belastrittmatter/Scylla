"use client";

import * as React from "react";
import { toast } from "sonner";
import { Drawer, DrawerContent, DrawerFooter } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import {
  dateToInput,
  getTaskDateRangeError,
  inputToDueDate,
  inputToStartDate,
} from "./task-utils";
import { TaskDrawerForm } from "./task-drawer-form";
import { TaskDrawerHeader } from "./task-drawer-header";
import { TaskCommentSection } from "./task-comment-section";
import { TaskDrawerDeleteButton } from "./task-drawer-delete-button";
import { TaskDrawerDraftSubTasks } from "./task-drawer-draft-sub-tasks";
import {
  TaskDrawerParentLink,
  TaskDrawerSubTasks,
  type SubTaskActions,
} from "./task-drawer-sub-tasks";
import type {
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskUser,
} from "./task-types";

interface TaskDrawerProps {
  task: TaskItem | null;
  isOpen: boolean;
  users: TaskUser[];
  onClose: () => void;
  /** Resolves the persisted task (null on failure); the drawer closes only then. */
  onSaveTask: (updated: TaskItem) => Promise<TaskItem | null>;
  /** Only passed when the user may delete this task. */
  onDeleteTask?: () => Promise<boolean>;
  /** Viewers: fields disabled, no save or comment input. */
  readOnly?: boolean;
  /** Enables the parent breadcrumb and the Sub-tasks section. */
  subTaskActions?: SubTaskActions;
}

export function TaskDrawer({ task, isOpen, ...props }: TaskDrawerProps) {
  if (!isOpen || !task) return null;

  return (
    <TaskDrawerInner key={task.id} task={task} isOpen={isOpen} {...props} />
  );
}

function TaskDrawerInner({
  task,
  isOpen,
  users,
  onClose,
  onSaveTask,
  onDeleteTask,
  readOnly,
  subTaskActions,
}: TaskDrawerProps & { task: TaskItem }) {
  const isDraft = task.id.startsWith("draft-");
  const [title, setTitle] = React.useState(task.title);
  const [description, setDescription] = React.useState(task.description || "");
  const [status, setStatus] = React.useState<TaskStatus>(
    task.status as TaskStatus,
  );
  const [priority, setPriority] = React.useState<TaskPriority>(
    task.priority as TaskPriority,
  );
  const [assigneeId, setAssigneeId] = React.useState<string>(
    task.assigneeId || "unassigned",
  );
  const [startDateStr, setStartDateStr] = React.useState(
    dateToInput(task.startDate),
  );
  const [dueDateStr, setDueDateStr] = React.useState(dateToInput(task.dueDate));
  const [estimatedMinutes, setEstimatedMinutes] = React.useState<number>(
    task.estimatedMinutes ?? 60,
  );

  const [isSaving, setIsSaving] = React.useState(false);
  // New task only: sub-task titles created right after the parent exists.
  const [draftSubTasks, setDraftSubTasks] = React.useState<string[]>([]);
  const [draftSubTask, setDraftSubTask] = React.useState("");

  const handleSave = async () => {
    if (readOnly || !title.trim() || isSaving) return;
    const rangeError = getTaskDateRangeError(startDateStr, dueDateStr);
    if (rangeError) {
      toast.error(rangeError);
      return;
    }

    const matchedAssignee =
      assigneeId === "unassigned"
        ? null
        : users.find((u) => u.id === assigneeId) || null;

    const updated: TaskItem = {
      ...task,
      title: title.trim(),
      description: description.trim() || null,
      status,
      priority,
      assigneeId: assigneeId === "unassigned" ? null : assigneeId,
      assignee: matchedAssignee,
      startDate: inputToStartDate(startDateStr),
      dueDate: inputToDueDate(dueDateStr),
      estimatedMinutes,
      updatedAt: new Date(),
    };

    setIsSaving(true);
    try {
      const saved = await onSaveTask(updated);
      if (!saved) return;
      // Includes text typed but not yet added with Enter.
      const subTitles = [...draftSubTasks, draftSubTask.trim()].filter(Boolean);
      if (isDraft && subTaskActions && subTitles.length > 0) {
        const add = subTaskActions.onAddSubTask;
        // In order, so the list keeps the typed order (sub-tasks sort by creation).
        void (async () => {
          for (const t of subTitles) await add(saved, t);
        })();
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSave();
    }
  };

  return (
    <Drawer
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      swipeDirection="right"
      showSwipeHandle
    >
      <DrawerContent
        onKeyDown={handleKeyDown}
        className="flex h-full w-full flex-col sm:max-w-md"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
          <TaskDrawerHeader isDraft={isDraft} />
          {subTaskActions && (
            <TaskDrawerParentLink
              task={task}
              onOpenTask={subTaskActions.onOpenTask}
            />
          )}

          <fieldset disabled={readOnly} className="contents">
            <TaskDrawerForm
              title={title}
              description={description}
              status={status}
              priority={priority}
              assigneeId={assigneeId}
              startDateStr={startDateStr}
              dueDateStr={dueDateStr}
              estimatedMinutes={estimatedMinutes}
              users={users}
              onTitleChange={setTitle}
              onDescriptionChange={setDescription}
              onStatusChange={setStatus}
              onPriorityChange={setPriority}
              onAssigneeChange={setAssigneeId}
              onStartDateChange={setStartDateStr}
              onDueDateChange={setDueDateStr}
              onEstimatedMinutesChange={setEstimatedMinutes}
            />
          </fieldset>

          {isDraft && subTaskActions && !readOnly && (
            <TaskDrawerDraftSubTasks
              titles={draftSubTasks}
              onChange={setDraftSubTasks}
              draft={draftSubTask}
              onDraftChange={setDraftSubTask}
            />
          )}

          {/* One nesting level: sub-tasks cannot have their own. */}
          {!isDraft && subTaskActions && !task.parentTaskId && (
            <TaskDrawerSubTasks
              task={task}
              readOnly={readOnly}
              {...subTaskActions}
            />
          )}

          {!isDraft && (
            <TaskCommentSection taskId={task.id} readOnly={readOnly} />
          )}
        </div>

        <DrawerFooter className="flex shrink-0 flex-row justify-end gap-2 border-t border-border p-4">
          {!isDraft && onDeleteTask && (
            <TaskDrawerDeleteButton
              title={task.title}
              onDelete={onDeleteTask}
              onDeleted={onClose}
            />
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            className="text-sm"
          >
            Cancel
          </Button>
          {!readOnly && (
            <Button
              size="sm"
              onClick={() => void handleSave()}
              disabled={!title.trim() || isSaving}
              className="text-sm"
            >
              {isDraft ? "Create Task" : "Save Changes"}
            </Button>
          )}
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
