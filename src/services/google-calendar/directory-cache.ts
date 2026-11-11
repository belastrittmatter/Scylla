import type { ResourceRoom, DirectoryUser } from "./types";

export const directoryCache: {
  cachedRooms: { data: ResourceRoom[]; expiresAt: number } | null;
  cachedUsersByAccount: Map<
    string,
    { data: DirectoryUser[]; expiresAt: number }
  >;
  hasAdminApiPermission: boolean;
} = {
  cachedRooms: null,
  cachedUsersByAccount: new Map(),
  hasAdminApiPermission: true,
};

/**
 * Clears in-memory directory and resource room caches.
 */
export function clearCache(): void {
  directoryCache.cachedRooms = null;
  directoryCache.cachedUsersByAccount.clear();
}
