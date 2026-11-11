import { createHash } from "crypto";
import type { DirectoryUser } from "./types";
import { directoryCache } from "./directory-cache";
import { parseGoogleUser } from "./parsers";
import { refreshAccountToken, getAccessToken } from "./tokens";
import { fetchWithMock } from "./transport";

/**
 * Searches Google Workspace directory users by name or email substring.
 */
export async function searchDirectoryUsers(
  query: string,
  accessTokenOrOptions?:
    string | { accountRecord?: unknown; accessToken?: string },
): Promise<DirectoryUser[]> {
  const q = query.trim();
  const lowerQuery = q.toLowerCase();
  const filterUsers = (users: DirectoryUser[]): DirectoryUser[] => {
    if (!q) return users;
    const filtered = users.filter(
      (u) =>
        u.name.toLowerCase().includes(lowerQuery) ||
        u.email.toLowerCase().includes(lowerQuery) ||
        (u.title && u.title.toLowerCase().includes(lowerQuery)) ||
        (u.department && u.department.toLowerCase().includes(lowerQuery)),
    );
    if (
      q.includes("@") &&
      !filtered.some((u) => u.email.toLowerCase() === lowerQuery)
    ) {
      return [...filtered, parseGoogleUser(q)];
    }
    return filtered;
  };

  const options =
    typeof accessTokenOrOptions === "object" && accessTokenOrOptions !== null
      ? accessTokenOrOptions
      : {
          accessToken:
            typeof accessTokenOrOptions === "string"
              ? accessTokenOrOptions
              : undefined,
        };

  const accountRec = options.accountRecord as
    { id?: string; userId?: string } | undefined;
  const accountKey = accountRec?.userId
    ? `user:${accountRec.userId}`
    : accountRec?.id
      ? `account:${accountRec.id}`
      : options.accessToken
        ? `token:${createHash("sha256").update(options.accessToken).digest("hex")}`
        : "anonymous";

  // Evict expired entries periodically to prevent memory leak
  const now = Date.now();
  for (const [key, entry] of directoryCache.cachedUsersByAccount.entries()) {
    if (entry.expiresAt <= now) {
      directoryCache.cachedUsersByAccount.delete(key);
    }
  }

  const cached = directoryCache.cachedUsersByAccount.get(accountKey);
  if (cached && Date.now() < cached.expiresAt && cached.data.length > 0) {
    const cachedMatches = filterUsers(cached.data);
    if (!q || cachedMatches.length > 0) {
      return cachedMatches;
    }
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

  const userMap = new Map<string, DirectoryUser>();

  if (!token) {
    console.warn(
      "Google Directory API access token not available for searchDirectoryUsers",
    );
    return [];
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  const adminUrl = q
    ? `https://admin.googleapis.com/admin/directory/v1/users?customer=my_customer&query=${encodeURIComponent(
        q,
      )}&maxResults=20`
    : "https://admin.googleapis.com/admin/directory/v1/users?customer=my_customer&maxResults=20";

  const [evRes, calRes, pRes, adminRes] = await Promise.all([
    fetchWithMock(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=250",
      { headers },
    ).catch((eventErr) => {
      console.warn(
        "Failed to extract teammates from Google Calendar events:",
        eventErr,
      );
      return null;
    }),
    fetchWithMock(
      "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250",
      { headers },
    ).catch((calErr) => {
      console.warn("CalendarList colleague discovery failed:", calErr);
      return null;
    }),
    q
      ? fetchWithMock(
          `https://people.googleapis.com/v1/people:searchDirectoryPeople?query=${encodeURIComponent(
            q,
          )}&readMask=names,emailAddresses,photos,organizations&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT&pageSize=20`,
          { headers },
        ).catch(() => null)
      : Promise.resolve(null),
    directoryCache.hasAdminApiPermission
      ? fetchWithMock(adminUrl, { headers }).catch((res) => {
          if (
            res &&
            typeof res === "object" &&
            "status" in res &&
            res.status === 403
          ) {
            directoryCache.hasAdminApiPermission = false;
          }
          return null;
        })
      : Promise.resolve(null),
  ]);

  // 1. Primary: Extract colleagues/attendees from Google Calendar Events (primary calendar)
  try {
    if (evRes?.ok) {
      const evData = await evRes.json();
      const items = (evData.items || []) as Array<{
        attendees?: Array<{
          email?: string;
          displayName?: string;
          resource?: boolean;
        }>;
        organizer?: { email?: string; displayName?: string };
      }>;

      for (const item of items) {
        // Check organizer
        if (item.organizer?.email) {
          const orgEmail = item.organizer.email.toLowerCase().trim();
          if (
            !orgEmail.includes("resource.calendar.google.com") &&
            !orgEmail.includes("group.calendar.google.com") &&
            !userMap.has(orgEmail)
          ) {
            userMap.set(
              orgEmail,
              parseGoogleUser(item.organizer.email, item.organizer.displayName),
            );
          }
        }

        // Check attendees
        for (const att of item.attendees || []) {
          const email = (att.email || "").toLowerCase().trim();
          if (!email) continue;

          const isRoom =
            att.resource === true ||
            email.includes("resource.calendar.google.com") ||
            email.includes("group.calendar.google.com") ||
            email.includes("meetingroom");

          if (!isRoom && !userMap.has(email)) {
            userMap.set(email, parseGoogleUser(att.email!, att.displayName));
          }
        }
      }
    }
  } catch (eventErr) {
    console.warn(
      "Failed to extract teammates from Google Calendar events:",
      eventErr,
    );
  }

  // 2. Secondary: Subscribed colleague calendars in Google CalendarList
  try {
    if (calRes?.ok) {
      const calData = await calRes.json();
      const items = (calData.items || []) as Array<Record<string, unknown>>;
      for (const cal of items) {
        const id = String(cal.id || "").toLowerCase();
        const summary = String(cal.summary || "");
        if (
          id.includes("@") &&
          !id.includes("resource.calendar.google.com") &&
          !id.includes("group.calendar.google.com") &&
          !id.includes("holiday@") &&
          !userMap.has(id)
        ) {
          userMap.set(id, parseGoogleUser(String(cal.id || ""), summary));
        }
      }
    }
  } catch (calErr) {
    console.warn("CalendarList colleague discovery failed:", calErr);
  }

  // 3. Tertiary: Google People API (if accessible)
  try {
    if (pRes?.ok) {
      const pData = await pRes.json();
      const people = (pData.people || []) as Array<{
        resourceName?: string;
        names?: Array<{ displayName?: string }>;
        emailAddresses?: Array<{ value?: string }>;
        photos?: Array<{ url?: string }>;
        organizations?: Array<{ title?: string; department?: string }>;
      }>;
      for (const p of people) {
        const emailObj = p.emailAddresses?.[0];
        const em = (emailObj?.value || "").toLowerCase();
        if (em && !userMap.has(em)) {
          const nameObj = p.names?.[0];
          const photoObj = p.photos?.[0];
          const orgObj = p.organizations?.[0];
          userMap.set(
            em,
            parseGoogleUser(
              em,
              nameObj?.displayName,
              photoObj?.url,
              orgObj?.title,
              orgObj?.department,
            ),
          );
        }
      }
    }
  } catch {
    // Ignore People API 403
  }

  // 4. Quaternary: Google Admin Directory API (if Super Admin)
  try {
    if (adminRes) {
      if (adminRes.status === 403) {
        directoryCache.hasAdminApiPermission = false;
      } else if (adminRes.ok) {
        const data = await adminRes.json();
        const users = (data.users || []) as Array<Record<string, unknown>>;
        for (const u of users) {
          const em = String(u.primaryEmail || "").toLowerCase();
          if (em && !userMap.has(em)) {
            const nameObj = u.name as { fullName?: string } | undefined;
            userMap.set(
              em,
              parseGoogleUser(
                String(u.primaryEmail || ""),
                nameObj?.fullName,
                u.thumbnailPhotoUrl ? String(u.thumbnailPhotoUrl) : undefined,
              ),
            );
          }
        }
      }
    }
  } catch {
    // Ignore Admin Directory API 403
  }

  const allUsers = Array.from(userMap.values());
  let combined = allUsers;
  const existingCache = directoryCache.cachedUsersByAccount.get(accountKey);
  if (existingCache && Date.now() < existingCache.expiresAt) {
    const mergedMap = new Map<string, DirectoryUser>();
    for (const u of existingCache.data) {
      mergedMap.set(u.email.toLowerCase(), u);
    }
    for (const u of allUsers) {
      mergedMap.set(u.email.toLowerCase(), u);
    }
    combined = Array.from(mergedMap.values());
  }
  if (combined.length > 0) {
    directoryCache.cachedUsersByAccount.set(accountKey, {
      data: combined,
      expiresAt: Date.now() + 180_000,
    });
  }

  return filterUsers(combined);
}
