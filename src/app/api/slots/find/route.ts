import { SchedulerService } from "@/services/scheduler";
import { FindSlotsParamsSchema } from "@/actions/schemas";
import { resolveUserId } from "@/services/api-utils";
import { UserService } from "@/services/user";
import { getGoogleAccount } from "@/services/google-account";

export async function POST(req: Request) {
  try {
    const callerId = await resolveUserId(req);
    if (!callerId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON in request body" },
        { status: 400 },
      );
    }

    const parseResult = FindSlotsParamsSchema.safeParse(body);
    if (!parseResult.success) {
      return Response.json(
        { error: parseResult.error.issues.map((i) => i.message).join(", ") },
        { status: 400 },
      );
    }

    // Every attendee must be a registered teammate; unknown addresses and other tenants are refused.
    const requested = parseResult.data.attendees.map((a) => a.trim());
    if (!(await UserService.areTeammates(callerId, requested))) {
      return Response.json(
        {
          error:
            "Forbidden: attendees must be registered members of your teams",
        },
        { status: 403 },
      );
    }

    // Availability is read with the caller's own Google credentials, never the server's.
    const googleAccount = (await getGoogleAccount(callerId)) ?? undefined;

    const slots = await SchedulerService.findSlots({
      ...parseResult.data,
      attendees: requested,
      callerUserId: callerId,
      accountRecord: googleAccount,
    });
    return Response.json(slots, { status: 200 });
  } catch (err) {
    console.error("POST /api/slots/find failed:", err);
    return Response.json({ error: "Failed to find slots" }, { status: 500 });
  }
}
