import { UserService } from "@/services/user";
import { resolveUserId } from "@/services/api-utils";
import { getGoogleAccessOptions } from "@/services/google-account";
import { userSearchQuerySchema } from "@/lib/validations/user";

export async function GET(req: Request) {
  try {
    const callerId = await resolveUserId(req);
    if (!callerId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);
    const parsedQ = userSearchQuerySchema.safeParse(
      url.searchParams.get("q") ?? "",
    );
    if (!parsedQ.success) {
      return Response.json(
        { error: parsedQ.error.issues[0].message },
        { status: 400 },
      );
    }
    const q = parsedQ.data;
    const limitParam = url.searchParams.get("limit");

    let limit = 20;
    if (limitParam !== null) {
      const parsedLimit = parseInt(limitParam, 10);
      if (isNaN(parsedLimit) || parsedLimit <= 0) {
        return Response.json(
          { error: "Invalid limit parameter" },
          { status: 400 },
        );
      }
      limit = Math.min(parsedLimit, 50);
    }

    const users = await UserService.searchTeammates(q, limit, {
      currentUserId: callerId,
      ...(await getGoogleAccessOptions(callerId)),
    });
    return Response.json(users, { status: 200 });
  } catch (err) {
    console.error("GET /api/users/search failed:", err);
    return Response.json({ error: "Failed to search users" }, { status: 500 });
  }
}
