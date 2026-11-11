import { isNull } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  index,
  integer,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { team, project } from "./teams";
export const task = pgTable(
  "task",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("todo"), // "todo" | "in_progress" | "in_review" | "done" | "cancelled"
    priority: text("priority").notNull().default("medium"), // "low" | "medium" | "high" | "urgent"
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    // Self-reference: one level of nesting; deleting a parent keeps its children.
    parentTaskId: text("parent_task_id").references(
      (): AnyPgColumn => task.id,
      { onDelete: "set null" },
    ),
    teamId: text("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    creatorId: text("creator_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assigneeId: text("assignee_id").references(() => user.id, {
      onDelete: "set null",
    }),
    dueDate: timestamp("due_date"),
    startDate: timestamp("start_date"),
    position: integer("position").default(0).notNull(),
    estimatedMinutes: integer("estimated_minutes").default(60),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_team_id_idx").on(table.teamId),
    index("task_project_id_idx").on(table.projectId),
    index("task_parent_task_id_idx").on(table.parentTaskId),
    index("task_assignee_id_idx").on(table.assigneeId),
    index("task_status_idx").on(table.status),
    index("task_priority_idx").on(table.priority),
  ],
);

export const taskComment = pgTable(
  "task_comment",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_comment_task_id_idx").on(table.taskId),
    index("task_comment_user_id_idx").on(table.userId),
  ],
);

export const taskTimeSession = pgTable(
  "task_time_session",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    endedAt: timestamp("ended_at"),
    durationSeconds: integer("duration_seconds").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("task_time_session_task_id_idx").on(table.taskId),
    index("task_time_session_started_at_idx").on(table.startedAt),
    uniqueIndex("task_time_session_active_task_idx")
      .on(table.taskId)
      .where(isNull(table.endedAt)),
  ],
);
