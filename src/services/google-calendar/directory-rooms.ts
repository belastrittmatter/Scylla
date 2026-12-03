import type { ResourceRoom, DirectoryUser } from "./types";
import { accountCacheKey, directoryCache } from "./directory-cache";
import { searchDirectoryUsers } from "./directory-users";
import { parseGoogleRoom, parseGoogleUser } from "./parsers";
import { refreshAccountToken, getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";

/**
 * Fetches calendar metadata (such as clean summary/name, resource type) directly from Google Calendar API.
 */
export async function getCalendarMetadata(
  calendarId: string,
  options?: {
    accessToken?: string;
    accountRecord?: {
      id: string;
      refreshToken?: string | null;
      accessToken?: string | null;
      accessTokenExpiresAt?: Date | null;
    };
  },
): Promise<{
  name: string;
  isResource: boolean;
  capacity?: number;
  building?: string;
  floor?: string;
  details?: string;
} | null> {
  const token = options?.accountRecord
    ? await refreshAccountToken(options.accountRecord)
    : await getAccessToken(options?.accessToken);

  if (!token) return null;

  try {
    const res = await fetchWithMock(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
    );
    if (res.ok) {
      const data = await res.json();
      const summary = String(data.summary || "");
      const isResource =
        calendarId.includes("resource.calendar.google.com") ||
        calendarId.includes("meetingroom") ||
        summary.toLowerCase().includes("room") ||
        summary.toLowerCase().includes("phòng");

      if (isResource) {
        const parsed = parseGoogleRoom(calendarId, summary);
        return {
          name: parsed.name,
          isResource: true,
          capacity: parsed.capacity,
          building: parsed.building,
          floor: parsed.floor,
          details: parsed.description,
        };
      } else {
        const parsed = parseGoogleUser(calendarId, summary);
        return {
          name: parsed.name,
          isResource: false,
          details: parsed.title,
        };
      }
    }
  } catch (err) {
    console.warn("getCalendarMetadata error:", err);
  }
  return null;
}

/**
 * Resolves attendee metadata (clean human name, whether it is a room/resource, details)
 * across cached Google resources, directories, and calendar metadata.
 */
export async function resolveAttendeeInfo(
  email: string,
  options?: {
    accessToken?: string;
    accountRecord?: {
      id: string;
      refreshToken?: string | null;
      accessToken?: string | null;
      accessTokenExpiresAt?: Date | null;
    };
  },
): Promise<{ name: string; isResource: boolean; details?: string }> {
  const lowerEmail = email.trim().toLowerCase();
  const isResourcePattern =
    lowerEmail.includes("resource.calendar.google.com") ||
    lowerEmail.includes("meetingroom");

  // 1. Check known rooms and teammates from Google in parallel
  const [rooms, users] = await Promise.all([
    listResourceRooms(options).catch(() => [] as ResourceRoom[]),
    isResourcePattern
      ? Promise.resolve([] as DirectoryUser[])
      : searchDirectoryUsers("", options).catch(() => [] as DirectoryUser[]),
  ]);

  const matchedRoom = rooms.find(
    (r) =>
      r.email.toLowerCase() === lowerEmail || r.id.toLowerCase() === lowerEmail,
  );
  if (matchedRoom) {
    return {
      name: matchedRoom.name,
      isResource: true,
      details: matchedRoom.description,
    };
  }

  const matchedUser = users.find((u) => u.email.toLowerCase() === lowerEmail);
  if (matchedUser) {
    return {
      name: matchedUser.name,
      isResource: false,
      details: matchedUser.title,
    };
  }

  // 3. Query Google Calendar directly for this calendar ID
  try {
    const meta = await getCalendarMetadata(email, options);
    if (meta) {
      return meta;
    }
  } catch {
    // ignore
  }

  // 4. Fallback formatting
  if (isResourcePattern) {
    return {
      name: "Meeting Room",
      isResource: true,
      details: `Room (${email})`,
    };
  }

  const userObj = parseGoogleUser(email);
  return {
    name: userObj.name,
    isResource: false,
    details: userObj.title,
  };
}

const MAX_ROOM_PAGES = 50;

/**
 * Lists physical resource rooms available in the organization from Google Workspace Directory.
 */
export async function listResourceRooms(
  accessTokenOrOptions?:
    string | { accountRecord?: unknown; accessToken?: string },
): Promise<ResourceRoom[]> {
  const options =
    typeof accessTokenOrOptions === "object" && accessTokenOrOptions !== null
      ? accessTokenOrOptions
      : {
          accessToken:
            typeof accessTokenOrOptions === "string"
              ? accessTokenOrOptions
              : undefined,
        };

  const cacheKey = accountCacheKey(options);
  const now = Date.now();
  for (const [key, entry] of directoryCache.cachedRoomsByAccount.entries()) {
    if (entry.expiresAt <= now) directoryCache.cachedRoomsByAccount.delete(key);
  }
  const cached = directoryCache.cachedRoomsByAccount.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt && cached.data.length > 0) {
    return cached.data;
  }

  const token = options.accountRecord
    ? await refreshAccountToken(
        options.accountRecord as {
          id: string;
          refreshToken?: string | null;
          accessToken?: string | null;
          accessTokenExpiresAt?: Date | null;
        },
      )
    : await getAccessToken(options.accessToken);

  if (!token) {
    throw new Error(
      "Google API access token is not available. Please sign in or re-authenticate.",
    );
  }

  const roomMap = new Map<string, ResourceRoom>();

  const items: Array<Record<string, unknown>> = [];
  let pageToken: string | undefined;
  const seenTokens = new Set<string>();
  do {
    if (pageToken) {
      if (seenTokens.has(pageToken) || seenTokens.size >= MAX_ROOM_PAGES - 1) {
        throw new Error(
          `Google Admin Directory rooms pagination aborted after ${seenTokens.size + 1} pages`,
        );
      }
      seenTokens.add(pageToken);
    }
    const url = new URL(
      "https://admin.googleapis.com/admin/directory/v1/customer/my_customer/resources/calendars",
    );
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await fetchWithMock(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    const data = await res.json();

    if (!res.ok) {
      const errMsg =
        (data as { error?: { message?: string } })?.error?.message ||
        `Google Admin Directory API request failed with HTTP ${res.status}`;
      throw new Error(errMsg);
    }

    items.push(...((data.items || []) as Array<Record<string, unknown>>));
    pageToken =
      typeof data.nextPageToken === "string" ? data.nextPageToken : undefined;
  } while (pageToken);
  for (const item of items) {
    const em = String(item.resourceEmail || "").toLowerCase();
    if (em && !roomMap.has(em)) {
      const itemCap =
        typeof item.capacity === "number"
          ? item.capacity
          : Number(item.capacity) || undefined;
      const itemDesc = String(
        item.userVisibleDescription || item.resourceDescription || "",
      );
      const itemBuilding = item.buildingId
        ? String(item.buildingId)
        : undefined;
      const itemFloor = item.floorName ? String(item.floorName) : undefined;

      roomMap.set(
        em,
        parseGoogleRoom(
          String(item.resourceEmail || ""),
          String(item.resourceName || ""),
          itemCap,
          itemDesc || undefined,
          itemBuilding,
          itemFloor,
        ),
      );
    }
  }

  const roomsResult = Array.from(roomMap.values());
  if (roomsResult.length > 0) {
    directoryCache.cachedRoomsByAccount.set(cacheKey, {
      data: roomsResult,
      expiresAt: Date.now() + 180_000,
    });
  }
  return roomsResult;
}
