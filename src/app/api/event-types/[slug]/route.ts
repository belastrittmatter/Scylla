import { SchedulerService } from "@/services/scheduler";
import { UserService } from "@/services/user";
import { resolveUserId } from "@/services/api-utils";

interface RouteParams {
  params: Promise<{ slug: string }> | { slug: string };
}

export async function GET(req: Request, context: RouteParams) {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { slug } = await context.params;
    if (!slug) {
      return Response.json({ error: "Slug is required" }, { status: 400 });
    }

    let et = await SchedulerService.getEventTypeBySlug(slug);
    if (!et) {
      // Try by ID in case slug is an ID
      et = await SchedulerService.getEventTypeById(slug);
    }

    // Same visibility as the list endpoint; hidden records look like missing ones.
    if (
      !et ||
      !(await SchedulerService.canViewEventTypesOf(userId, et.userId))
    ) {
      return Response.json({ error: "Event type not found" }, { status: 404 });
    }

    const hostUser = et.userId
      ? await UserService.getUserById(et.userId).catch(() => null)
      : null;
    const host = hostUser
      ? {
          id: hostUser.id,
          name: hostUser.name,
          email: hostUser.email,
          image: hostUser.image || null,
        }
      : null;

    return Response.json({ eventType: et, host }, { status: 200 });
  } catch (err) {
    console.error("GET /api/event-types/[slug] failed:", err);
    return Response.json(
      { error: "Failed to fetch event type details" },
      { status: 500 },
    );
  }
}
