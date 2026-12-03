"use client";

import * as React from "react";
import { splitSubTasks } from "./task-selectors";
import type { TaskItem } from "./task-types";

interface TaskTree {
  parentOf: (task: Pick<TaskItem, "parentTaskId">) => TaskItem | undefined;
  subTasksOf: (task: Pick<TaskItem, "id">) => TaskItem[];
}

const EMPTY: TaskTree = { parentOf: () => undefined, subTasksOf: () => [] };

// Context instead of drilling through board → column → card; views outside the workspace get EMPTY.
const TaskTreeContext = React.createContext<TaskTree>(EMPTY);

/** Parent/sub-task lookups over the whole workspace list (not the filtered view). */
export function TaskTreeProvider({
  tasks,
  children,
}: {
  tasks: TaskItem[];
  children: React.ReactNode;
}) {
  const tree = React.useMemo<TaskTree>(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const { childrenOf } = splitSubTasks(tasks);
    return {
      parentOf: (t) => (t.parentTaskId ? byId.get(t.parentTaskId) : undefined),
      subTasksOf: (t) => childrenOf.get(t.id) ?? [],
    };
  }, [tasks]);
  return (
    <TaskTreeContext.Provider value={tree}>{children}</TaskTreeContext.Provider>
  );
}

export const useTaskTree = () => React.useContext(TaskTreeContext);
