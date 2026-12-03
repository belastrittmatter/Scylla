import type { CalendarEventAttendee } from "./types";

export function toIsoString(val: Date | string): string {
  if (val instanceof Date) return val.toISOString();
  return new Date(val).toISOString();
}

export function normalizeAttendees(
  attendees?: Array<
    string | { email: string; name?: string; responseStatus?: string }
  >,
  roomEmail?: string,
): CalendarEventAttendee[] {
  const result: CalendarEventAttendee[] = [];
  const seen = new Set<string>();

  if (attendees) {
    for (const a of attendees) {
      if (typeof a === "string") {
        const email = a.trim();
        if (email && !seen.has(email)) {
          seen.add(email);
          result.push({ email, responseStatus: "needsAction" });
        }
      } else if (a && a.email) {
        const email = a.email.trim();
        if (email && !seen.has(email)) {
          seen.add(email);
          result.push({
            email,
            name: a.name,
            responseStatus: a.responseStatus || "needsAction",
          });
        }
      }
    }
  }

  if (roomEmail) {
    const trimmedRoom = roomEmail.trim();
    if (trimmedRoom && !seen.has(trimmedRoom)) {
      seen.add(trimmedRoom);
      result.push({
        email: trimmedRoom,
        resource: true,
        responseStatus: "accepted",
      });
    }
  }

  return result;
}
