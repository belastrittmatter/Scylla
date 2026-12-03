import {
  pgTable,
  text,
  timestamp,
  boolean,
  index,
  integer,
  jsonb,
} from "drizzle-orm/pg-core";
// ---------------------------------------------------------------------------
// 2. Physical Meeting Room Catalog
// ---------------------------------------------------------------------------

export const meetingRoom = pgTable(
  "meeting_room",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    googleResourceEmail: text("google_resource_email"),
    officeLocation: text("office_location").default("hcm"),
    capacity: integer("capacity").notNull().default(0),
    features: jsonb("features").$type<string[]>().default([]).notNull(),
    equipment: jsonb("equipment").$type<string[]>().default([]).notNull(),
    building: text("building"),
    floor: text("floor"),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("meeting_room_email_idx").on(table.email),
    index("meeting_room_capacity_idx").on(table.capacity),
  ],
);
