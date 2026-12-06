import { TaskService } from "@/services/task/task-service";

export function parseAndValidateDate(
  dateStr: string | undefined | null,
  fieldName: string,
): Date | undefined | null {
  if (dateStr === undefined) return undefined;
  if (dateStr === null || dateStr.trim() === "") return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    throw new Error(
      `Invalid date format for ${fieldName}: '${dateStr}'. Expected ISO timestamp or YYYY-MM-DD.`,
    );
  }
  return d;
}

/** Session stats plus sub-task fields, keyed by task id, for task tool output. */
export async function loadTaskExtras(taskIds: string[]) {
  const [statsMap, progressMap] = await Promise.all([
    TaskService.getSessionStats(taskIds),
    TaskService.getSubTaskProgress(taskIds),
  ]);
  return {
    statsMap,
    subTaskFields: (t: { id: string; parentTaskId: string | null }) => ({
      parentTaskId: t.parentTaskId,
      subTaskProgress: progressMap.get(t.id) ?? null,
    }),
  };
}
