import {
  pgTable,
  text,
  timestamp,
  boolean,
  index,
  integer,
  jsonb,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { meetingRoom } from "./rooms";
import { booking } from "./booking";
// ---------------------------------------------------------------------------
// 6. Meeting Invites / Shareable Collective Scheduling Links
// ---------------------------------------------------------------------------

export const meetingInvite = pgTable(
  "meeting_invite",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    duration: integer("duration").notNull().default(30),
    organizerUserId: text("organizer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    memberEmails: jsonb("member_emails")
      .$type<string[]>()
      .default([])
      .notNull(),
    locationType: text("location_type").default("meet").notNull(),
    roomId: text("room_id").references(() => meetingRoom.id, {
      onDelete: "set null",
    }),
    isRestricted: boolean("is_restricted").default(false).notNull(),
    allowedEmails: jsonb("allowed_emails")
      .$type<string[]>()
      .default([])
      .notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    bookingId: text("booking_id").references(() => booking.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("meeting_invite_slug_idx").on(table.slug),
    index("meeting_invite_organizerUserId_idx").on(table.organizerUserId),
  ],
);
