import { createHash } from "crypto";
import type { ResourceRoom, DirectoryUser } from "./types";

type CacheEntry<T> = { data: T[]; expiresAt: number };

export const directoryCache: {
  cachedRoomsByAccount: Map<string, CacheEntry<ResourceRoom>>;
  cachedUsersByAccount: Map<string, CacheEntry<DirectoryUser>>;
  hasAdminApiPermission: boolean;
} = {
  cachedRoomsByAccount: new Map(),
  cachedUsersByAccount: new Map(),
  hasAdminApiPermission: true,
};

/**
 * Cache key per caller, so one account's directory results are never served to another.
 */
export function accountCacheKey(options: {
  accountRecord?: unknown;
  accessToken?: string;
}): string {
  const accountRec = options.accountRecord as
    { id?: string; userId?: string; accessToken?: string | null } | undefined;
  const token = options.accessToken || accountRec?.accessToken;
  return accountRec?.userId
    ? `user:${accountRec.userId}`
    : accountRec?.id
      ? `account:${accountRec.id}`
      : token
        ? `token:${createHash("sha256").update(token).digest("hex")}`
        : "anonymous";
}

/**
 * Clears in-memory directory and resource room caches.
 */
export function clearCache(): void {
  directoryCache.cachedRoomsByAccount.clear();
  directoryCache.cachedUsersByAccount.clear();
}
