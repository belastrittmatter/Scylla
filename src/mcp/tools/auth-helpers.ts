import { TeamService } from "@/services/team/team-service";
import { UserService } from "@/services/user";
import { ProjectService } from "@/services/project/project-service";
import { hasTeamRole, type TeamWithMembers } from "@/services/team/team-types";
import type { Project } from "@/db/schema";
import { TeamPermissionError } from "@/services/team/team-service";
import {
  SubTaskDepthError,
  TaskAccessError,
  TaskDateRangeError,
} from "@/services/task/task-service";
import { MeetingInviteError } from "@/services/meeting-invite/meeting-invite-types";
import { BusyQueryError } from "@/services/calendar/busy-query";
import { ZodError } from "zod";
import type { McpToolContext } from "../types";

export async function resolveTeamAndVerifyAccess(
  teamIdOrSlug: string,
  userId: string,
  requiredRole?: "owner" | "admin" | "member" | "viewer",
): Promise<TeamWithMembers> {
  // Same resolution as Server Actions: exact id wins, then slug; callers act on the returned team.id.
  const teamId = await TeamService.resolveTeamId(teamIdOrSlug);
  const matched = teamId ? await TeamService.getTeamById(teamId) : null;

  if (!matched) {
    throw new Error(`Team '${teamIdOrSlug}' not found.`);
  }

  const isOwner = matched.ownerId === userId;
  const member = matched.members?.find((m) => m.userId === userId);

  if (!isOwner && !member) {
    throw new Error(
      `Access denied to team '${teamIdOrSlug}'. Caller is not a member.`,
    );
  }

  // "owner" stays tied to team.ownerId (team deletion), matching REST.
  if (requiredRole === "owner" && !isOwner) {
    throw new Error(
      `Permission denied: Only the team owner can perform this operation.`,
    );
  }

  const role = isOwner ? "owner" : member?.role;
  if (requiredRole === "admin" && !hasTeamRole(role, "admin")) {
    throw new Error(`Permission denied: Team owner or admin role required.`);
  }

  if (requiredRole === "member" && !hasTeamRole(role, "member")) {
    throw new Error(
      `Permission denied: Member or higher role required, viewer is read-only.`,
    );
  }

  return matched;
}

/** Below this length only an exact name (or email/id) resolves a person, never a substring. */
export const MIN_NAME_MATCH = 3;

type Candidate = { id: string; name?: string | null; email?: string | null };

/** A name that matches several people: never pick one, list them and ask for an email or id. */
export function ambiguousNameError(query: string, candidates: Candidate[]) {
  const list = candidates
    .map((c) => `${c.name || c.email} <${c.email}> (id ${c.id})`)
    .join("; ");
  return new Error(
    `'${query}' matches ${candidates.length} people: ${list}. Ask the user which one they mean and retry with that email or user id.`,
  );
}

/**
 * Resolves "me", a user id, an email or a name among the team's members only, so the
 * answer never reveals whether an account exists outside the team.
 */
export function resolveTeamMemberId(
  input: string,
  currentUserId: string,
  team: TeamWithMembers,
): string {
  const raw = input.trim();
  const q = raw.toLowerCase();
  if (q === "me") return currentUserId;
  const people = team.members.map((m) => ({
    id: m.userId,
    name: m.user?.name,
    email: m.user?.email,
  }));
  const exact = people.find(
    (p) => p.id === raw || p.email?.toLowerCase() === q,
  );
  if (exact) return exact.id;
  const named = people.filter((p) => p.name?.toLowerCase() === q);
  const matches = named.length
    ? named
    : people.filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.email?.toLowerCase().includes(q),
      );
  if (q && matches.length > 1) throw ambiguousNameError(raw, matches);
  if (matches.length === 1 && (named.length || q.length >= MIN_NAME_MATCH)) {
    return matches[0].id;
  }
  throw new Error(
    `'${raw}' is not a member of team '${team.name}'. Use a member's email or user id (see get_team).`,
  );
}

export async function resolveUserId(
  input: string | undefined | null,
  currentUserId: string,
  ctx: McpToolContext,
): Promise<string | null> {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === "me") return currentUserId;

  const existingUser = await UserService.getUserById(trimmed);
  if (existingUser) return existingUser.id;

  const emailOrName = await ctx.resolveAttendeeEmail(trimmed);
  if (emailOrName) {
    const foundUser = await UserService.getUserByEmail(emailOrName);
    if (foundUser) return foundUser.id;
  }

  if (emailOrName !== trimmed) {
    const foundByEmail = await UserService.getUserByEmail(trimmed);
    if (foundByEmail) return foundByEmail.id;
  }

  return null;
}

export async function resolveProject(
  projectIdOrSlug: string | undefined | null,
  userId?: string,
  teamId?: string,
): Promise<Project | null> {
  if (!projectIdOrSlug) return null;
  const trimmed = projectIdOrSlug.trim();
  if (!trimmed) return null;

  // 1. Try direct ID lookup (and slug within teamId if provided, in parallel)
  const [byId, byTeamSlug] = await Promise.all([
    ProjectService.getProjectById(trimmed),
    teamId
      ? ProjectService.getProjectBySlug(teamId, trimmed)
      : Promise.resolve(null),
  ]);
  if (byId) {
    if (userId) {
      const isMember = await TeamService.isTeamMember(byId.teamId, userId);
      if (!isMember) return null;
    }
    return byId;
  }
  if (byTeamSlug) {
    if (userId) {
      const isMember = await TeamService.isTeamMember(
        byTeamSlug.teamId,
        userId,
      );
      if (!isMember) return null;
    }
    return byTeamSlug;
  }

  // 2. Try lookup across user's teams if userId is provided
  if (userId) {
    const userTeams = await TeamService.listUserTeams(userId);
    const teamProjects = await Promise.all(
      userTeams.map((t) => ProjectService.getProjectBySlug(t.id, trimmed)),
    );
    const matched = teamProjects.find(Boolean);
    if (matched) return matched;
  }

  return null;
}

export class InsufficientScopeError extends Error {
  readonly code = "insufficient_scope";
  readonly requiredScope: string;

  constructor(requiredScope: string, message?: string) {
    super(
      message ??
        `Insufficient scope: required capability or scope '${requiredScope}' is missing.`,
    );
    this.name = "InsufficientScopeError";
    this.requiredScope = requiredScope;
  }
}

export function enforceToolScope(
  ctx: McpToolContext,
  requiredScope: string,
): void {
  ctx.assertScope(requiredScope);
}

export function verifyScope(ctx: McpToolContext, requiredScope: string) {
  if (ctx.hasScope(requiredScope)) return null;
  return scopeErrorResult(
    requiredScope,
    `Access denied. Missing required capability or scope '${requiredScope}'.`,
  );
}

// Spec-shaped: only `isError`, `content` and `structuredContent`.
function scopeErrorResult(requiredScope: string | undefined, message: string) {
  return {
    isError: true,
    structuredContent: {
      code: "insufficient_scope",
      ...(requiredScope ? { required_scope: requiredScope } : {}),
      message,
    },
    content: [
      {
        type: "text" as const,
        text: `Error [insufficient_scope]: ${message}`,
      },
    ],
  };
}

export function formatToolSuccess(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

const PUBLIC_ERRORS = [
  TeamPermissionError,
  TaskAccessError,
  TaskDateRangeError,
  SubTaskDepthError,
  MeetingInviteError,
  BusyQueryError,
];

// Plain Errors from our own code and the domain errors above are written for the caller.
// Anything else (DB driver, Google API, runtime errors, Node errors with a `code`) can carry
// internals, so it is logged and replaced.
function publicMessage(err: unknown): string {
  if (err instanceof ZodError) {
    return `Invalid input: ${err.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ")}`;
  }
  if (
    err instanceof Error &&
    ((err.constructor === Error && !("code" in err)) ||
      PUBLIC_ERRORS.some((E) => err instanceof E))
  ) {
    return err.message;
  }
  console.error("[MCP] Internal tool error:", err);
  return "Internal error while running the tool. Retry later; if it keeps failing, report it.";
}

export function formatToolError(err: unknown) {
  if (err instanceof InsufficientScopeError) {
    return scopeErrorResult(err.requiredScope, err.message);
  }
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Error: ${publicMessage(err)}`,
      },
    ],
  };
}
