// Pure team-role rules shared by server (services) and client (components).
import { z } from "zod";

export const TeamRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export const ROLE_PRIORITY: Record<TeamRole, number> = {
  owner: 0,
  admin: 1,
  member: 2,
  viewer: 3,
};

/** Single role-rank rule for REST, MCP and actions: owner > admin > member > viewer. */
export function hasTeamRole(
  role: string | null | undefined,
  min: TeamRole,
): boolean {
  const rank = ROLE_PRIORITY[role as TeamRole];
  return rank !== undefined && rank <= ROLE_PRIORITY[min];
}
