import { UserService } from "../user";

/**
 * Whether `callerId` may see event types owned by `ownerId`: their own, a
 * teammate's, or a system template (null owner).
 */
export async function canViewEventTypesOf(
  callerId: string,
  ownerId: string | null,
): Promise<boolean> {
  if (!ownerId || ownerId === callerId) return true;
  return (await UserService.getTeammateIds(callerId)).includes(ownerId);
}
