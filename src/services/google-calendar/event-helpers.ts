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

/** A non-OK Google API response; `message` keeps the raw body, so never show it to clients. */
export class GoogleApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Google's short reason: `error.errors[0].reason`, else `error.status`. */
    readonly reason?: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export function googleErrorReason(data: unknown): string | undefined {
  const err = (
    data as {
      error?: { status?: unknown; errors?: Array<{ reason?: unknown }> };
    } | null
  )?.error;
  const reason = err?.errors?.[0]?.reason ?? err?.status;
  return typeof reason === "string" ? reason : undefined;
}

export async function googleApiError(
  prefix: string,
  res: Response,
): Promise<GoogleApiError> {
  const body = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(body);
  } catch {
    // Non-JSON body: no reason.
  }
  return new GoogleApiError(
    `${prefix}: ${body}`,
    res.status,
    googleErrorReason(data),
  );
}
