import type { McpServer } from "@modelcontextprotocol/server";
import { inArray } from "drizzle-orm";
import { db, user } from "@/db";
import { RoomService } from "@/services/rooms";
import { DATE_ONLY, SchedulerService, windowBound } from "@/services/scheduler";
import { UserService } from "@/services/user";
import {
  buildScheduleComparisonMarkdown,
  formatEmailToName,
} from "@/utils/mcp-markdown-builder";
import { getScheduleUiHtml } from "@/utils/mcp-ui-builder";
import {
  addDays,
  validTimeZone,
  zonedDate,
  zonedMidnight,
} from "@/utils/zoned-midnight";
import {
  compareSchedulesSchema,
  findCommonMeetingSlotsSchema,
} from "../schemas";
import type { McpToolContext } from "../types";
import { verifyScope } from "./auth-helpers";

function filterIntervalsForDate(
  intervals: readonly { start: string; end: string }[],
  dateStr: string,
  timeZone: string,
): { start: string; end: string }[] {
  const dayStart = zonedMidnight(dateStr, timeZone).getTime();
  const dayEnd = zonedMidnight(addDays(dateStr, 1), timeZone).getTime() - 1;
  if (Number.isNaN(dayStart) || Number.isNaN(dayEnd)) return [...intervals];
  return intervals
    .filter((i) => {
      const s = new Date(i.start).getTime();
      const e = new Date(i.end).getTime();
      return s < dayEnd && e > dayStart;
    })
    .map((i) => {
      const s = new Date(i.start).getTime();
      const e = new Date(i.end).getTime();
      if (s >= dayStart && e <= dayEnd) return i;
      return {
        start: new Date(Math.max(s, dayStart)).toISOString(),
        end: new Date(Math.min(e, dayEnd)).toISOString(),
      };
    });
}

/** Rooms and per-calendar busy times; throws on a failed lookup so nothing reads as free. */
async function loadRoomsAndBusy(
  start: Date,
  end: Date,
  attendeeEmails: string[],
  accessToken?: string | null,
) {
  const busyByEmail = new Map<string, { start: string; end: string }[]>();
  const dbNameByEmail = new Map<string, string>();
  const addBusy = (email: string, s: string, e: string) => {
    const key = email.toLowerCase();
    const arr = busyByEmail.get(key) || [];
    if (!arr.some((b) => b.start === s && b.end === e))
      arr.push({ start: s, end: e });
    busyByEmail.set(key, arr);
  };
  const lowerEmails = attendeeEmails.map((e) => e.toLowerCase());
  const [allRooms, dbUsers] = await Promise.all([
    RoomService.listRooms(undefined, accessToken ? { accessToken } : undefined),
    lowerEmails.length > 0
      ? db.select().from(user).where(inArray(user.email, lowerEmails))
      : Promise.resolve([]),
  ]);
  const { bookings, freeBusy } = await SchedulerService.loadBusy({
    start,
    end,
    emails: lowerEmails,
    userIds: dbUsers.map((u) => u.id),
    roomIds: allRooms.map((r) => r.id),
    calendarEmails: Array.from(
      new Set([
        ...attendeeEmails,
        ...allRooms
          .flatMap((r) => [r.email, r.googleResourceEmail])
          .filter((e): e is string => Boolean(e)),
      ]),
    ),
    // Without the caller's own token, skip Google rather than fall back to server credentials.
    credentials: accessToken ? { accessToken } : undefined,
  });

  const emailByUserId = new Map<string, string>();
  for (const u of dbUsers) {
    if (u.email) {
      const em = u.email.toLowerCase();
      if (u.id) emailByUserId.set(u.id, em);
      if (u.name) dbNameByEmail.set(em, u.name);
    }
  }

  const roomEmailById = new Map(allRooms.map((r) => [r.id, r.email]));
  for (const b of bookings) {
    const sIso = b.startTime.toISOString();
    const eIso = b.endTime.toISOString();
    const orgEmail = emailByUserId.get(b.organizerUserId);
    if (orgEmail) addBusy(orgEmail, sIso, eIso);
    if (b.roomId) {
      const rEmail = roomEmailById.get(b.roomId);
      if (rEmail) addBusy(rEmail, sIso, eIso);
    }
    for (const a of b.attendees || []) {
      if (a.email) addBusy(a.email, sIso, eIso);
    }
  }
  for (const [email, list] of Object.entries(freeBusy)) {
    for (const b of list) addBusy(email, b.start, b.end);
  }

  const rooms = allRooms.map((r) => {
    const primaryBusy = r.email
      ? busyByEmail.get(r.email.toLowerCase()) || []
      : [];
    const resourceBusy =
      r.googleResourceEmail &&
      r.googleResourceEmail.toLowerCase() !== r.email?.toLowerCase()
        ? busyByEmail.get(r.googleResourceEmail.toLowerCase()) || []
        : [];
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      capacity: r.capacity,
      officeLocation: r.officeLocation,
      busy: [...primaryBusy, ...resourceBusy],
    };
  });
  return { rooms, busyByEmail, dbNameByEmail };
}

/** `loadRoomsAndBusy`, or an `isError` result when a lookup fails. */
async function tryLoadRoomsAndBusy(
  ...args: Parameters<typeof loadRoomsAndBusy>
) {
  try {
    return await loadRoomsAndBusy(...args);
  } catch (err) {
    console.warn("schedule tools: availability lookup failed:", err);
    return errorResult(
      "Error: could not load calendars and bookings, so availability is unknown. Try again.",
    );
  }
}

const invalidZoneText = (zone: string) =>
  `Error: unknown timezone "${zone}". Use an IANA name such as "Europe/Berlin".`;

function errorResult(text: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text }],
  };
}

export function registerScheduleTools(server: McpServer, ctx: McpToolContext) {
  // 0. Register UI Resource for MCP Apps (SEP-1865)
  server.registerResource(
    "calendar_schedule_comparison_app",
    "ui://calendar/schedule-comparison",
    {
      mimeType: "text/html;profile=mcp-app",
      description:
        "MCP App UI resource for find_common_meeting_slots and compare_schedules. Renders multi-person and meeting-room busy/free timelines (08:00-18:00 ICT) and invokes book_meeting, find_common_meeting_slots, and list_meeting_rooms.",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/html;profile=mcp-app",
          text: getScheduleUiHtml(),
        },
      ],
    }),
  );

  // 1. Tool: find_common_meeting_slots
  server.registerTool(
    "find_common_meeting_slots",
    {
      description:
        "Compute mutual conflict-free meeting time slots across attendees (emails or names/nicknames like 'alex') and physical rooms using Google Calendar Free/Busy. Returns a Markdown summary and mounts the interactive calendar_schedule_comparison_app (ui://calendar/schedule-comparison) for slot selection, room filtering, and direct booking.",
      inputSchema: findCommonMeetingSlotsSchema,
      _meta: {
        ui: {
          resourceUri: "ui://calendar/schedule-comparison",
          visibility: ["model", "app"],
        },
        "ui/resourceUri": "ui://calendar/schedule-comparison",
      },
    },
    async ({
      attendees,
      durationMinutes,
      startDate,
      endDate,
      timezone,
      roomId,
      suggestedTitle,
    }) => {
      const scopeErr = verifyScope(ctx, "calendar.readonly");
      if (scopeErr) return scopeErr;
      if (timezone && !validTimeZone(timezone, "")) {
        return errorResult(invalidZoneText(timezone));
      }

      const [token, currentUserProfile] = await Promise.all([
        ctx.getAccessToken(),
        ctx.getCurrentUser(),
      ]);
      const currentEmail = (
        currentUserProfile.email || "me@example.com"
      ).toLowerCase();

      const resolvedAttendees: string[] = [currentEmail];
      const nameByEmail = new Map<string, string>();
      if (currentUserProfile.name)
        nameByEmail.set(currentEmail, currentUserProfile.name);

      const candidateInputs = attendees
        .map((att) => att.trim())
        .filter((trimmed) => {
          if (!trimmed) return false;
          const lower = trimmed.toLowerCase();
          return !(
            lower === "me" ||
            lower === "self" ||
            lower === "myself" ||
            lower === currentEmail ||
            (currentUserProfile.name &&
              lower === currentUserProfile.name.toLowerCase())
          );
        });

      const resolvedCandidates = await Promise.all(
        candidateInputs.map(async (trimmed) => {
          if (trimmed.includes("@")) {
            return {
              email: trimmed.toLowerCase(),
              name: undefined as string | undefined,
            };
          }
          try {
            const matches = await UserService.searchTeammates(trimmed, 1, {
              currentUserId: ctx.userId ?? "",
              accessToken: token || undefined,
            });
            if (matches.length > 0 && matches[0].email) {
              return {
                email: matches[0].email.toLowerCase(),
                name: matches[0].name || undefined,
              };
            }
          } catch {
            // fallback below
          }
          const email = await ctx.resolveAttendeeEmail(trimmed, token);
          return { email, name: undefined as string | undefined };
        }),
      );

      for (const { email, name } of resolvedCandidates) {
        if (email && !resolvedAttendees.includes(email)) {
          resolvedAttendees.push(email);
        }
        if (email && name && !nameByEmail.has(email)) {
          nameByEmail.set(email, name);
        }
      }

      if (
        !(await UserService.areTeammates(ctx.userId ?? "", resolvedAttendees))
      ) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Attendees must be registered members of your teams.",
            },
          ],
        };
      }

      const zone = await SchedulerService.resolveWindowZone(
        timezone,
        ctx.userId,
      );
      const start = startDate ? windowBound(startDate, zone) : new Date();
      // A date-only endDate includes that whole day.
      const end = endDate
        ? windowBound(
            DATE_ONLY.test(endDate) ? addDays(endDate, 1) : endDate,
            zone,
          )
        : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);

      const loaded = await tryLoadRoomsAndBusy(
        start,
        end,
        resolvedAttendees,
        token,
      );
      if ("isError" in loaded) return loaded;
      const { rooms, busyByEmail, dbNameByEmail } = loaded;
      const selectedRoom = roomId
        ? rooms.find((r) => String(r.id) === String(roomId))
        : null;

      const prefetchedBusy: { start: string; end: string }[] = [];
      for (const em of resolvedAttendees) {
        const list = busyByEmail.get(em.toLowerCase());
        if (list) prefetchedBusy.push(...list);
      }
      // Busy under the room's email and its googleResourceEmail.
      if (selectedRoom) prefetchedBusy.push(...selectedRoom.busy);

      const slots = await SchedulerService.findSlots({
        eventTypeId: "custom",
        durationMinutes,
        startDate: start,
        endDate: end,
        timeZone: zone,
        attendees: resolvedAttendees,
        roomId,
        accessToken: token || undefined,
        prefetchedBusy,
      });

      const getName = (em: string) =>
        nameByEmail.get(em) ||
        dbNameByEmail.get(em.toLowerCase()) ||
        formatEmailToName(em);

      const otherPeopleEmails = resolvedAttendees.filter(
        (e) =>
          e.toLowerCase() !== currentEmail &&
          e.includes("@") &&
          !e.toLowerCase().includes("resource.calendar.google.com"),
      );
      const primaryTargetEmail = otherPeopleEmails[0] || currentEmail;

      const rawDateStr = zonedDate(start, zone);
      const allMutualSlots = slots.map((s) => ({ start: s.start, end: s.end }));
      const slotsOnStartDay = filterIntervalsForDate(
        allMutualSlots,
        rawDateStr,
        zone,
      );
      const dateStr =
        slotsOnStartDay.length === 0 && allMutualSlots.length > 0
          ? zonedDate(new Date(allMutualSlots[0].start), zone)
          : rawDateStr;
      const mutualSlotsArr = filterIntervalsForDate(
        allMutualSlots,
        dateStr,
        zone,
      );
      const getBusyForDate = (em: string) =>
        filterIntervalsForDate(
          busyByEmail.get(em.toLowerCase()) || [],
          dateStr,
          zone,
        );
      const dayRooms = rooms.map((r) => ({
        ...r,
        busy: filterIntervalsForDate(r.busy, dateStr, zone),
      }));

      const currentUserObj = {
        name:
          currentUserProfile.name || dbNameByEmail.get(currentEmail) || "You",
        email: currentEmail,
        busy: getBusyForDate(currentEmail),
      };
      const targetUserObj = {
        name: getName(primaryTargetEmail),
        email: primaryTargetEmail,
        busy: getBusyForDate(primaryTargetEmail),
      };
      const otherPeople = otherPeopleEmails.map((email) => ({
        name: getName(email),
        email,
        busy: getBusyForDate(email),
      }));

      const markdown = buildScheduleComparisonMarkdown({
        currentUser: currentUserObj,
        targetUser: targetUserObj,
        allAttendees: otherPeople,
        dateStr,
        mutualSlots: mutualSlotsArr,
        durationMinutes,
        room: selectedRoom
          ? {
              name: selectedRoom.name,
              capacity: selectedRoom.capacity,
              email: selectedRoom.email,
            }
          : null,
        suggestedTitle: suggestedTitle || undefined,
      });

      const structuredContent = {
        currentUser: currentUserObj,
        targetUser: targetUserObj,
        allAttendees: otherPeople,
        dateStr,
        mutualSlots: mutualSlotsArr,
        durationMinutes,
        rooms: dayRooms,
        selectedRoomId: selectedRoom?.id || roomId,
        suggestedTitle: suggestedTitle || undefined,
      };

      const html = getScheduleUiHtml(structuredContent);

      return {
        content: [
          {
            type: "text",
            text: markdown,
          },
          {
            type: "resource",
            resource: {
              uri: "ui://calendar/schedule-comparison",
              mimeType: "text/html;profile=mcp-app",
              text: html,
            },
          },
        ],
        structuredContent,
      };
    },
  );

  // 2. Tool: compare_schedules
  server.registerTool(
    "compare_schedules",
    {
      description:
        "Compare the authenticated user's schedule with a target colleague's busy periods and compute mutual free slots for a single date. Returns a Markdown summary and mounts the interactive calendar_schedule_comparison_app (ui://calendar/schedule-comparison) for slot selection, room filtering, and direct booking.",
      inputSchema: compareSchedulesSchema,
      _meta: {
        ui: {
          resourceUri: "ui://calendar/schedule-comparison",
          visibility: ["model", "app"],
        },
        "ui/resourceUri": "ui://calendar/schedule-comparison",
      },
    },
    async ({
      targetUser: targetUserParam,
      date,
      durationMinutes = 30,
      timezone,
      roomId,
      roomEmail,
      suggestedTitle,
      suggestedAgenda,
    }) => {
      const scopeErr = verifyScope(ctx, "calendar.readonly");
      if (scopeErr) return scopeErr;
      if (timezone && !validTimeZone(timezone, "")) {
        return errorResult(invalidZoneText(timezone));
      }

      const [token, currentUserProfile] = await Promise.all([
        ctx.getAccessToken(),
        ctx.getCurrentUser(),
      ]);

      let targetEmail = targetUserParam.trim();
      let targetProfile: {
        name: string;
        email: string;
        avatarUrl?: string | null;
        title?: string;
      } = {
        name: targetEmail,
        email: targetEmail,
      };

      const teammates = await UserService.searchTeammates(targetUserParam, 5, {
        currentUserId: ctx.userId ?? "",
        accessToken: token || undefined,
      });

      if (teammates.length > 0) {
        const match = teammates[0];
        targetEmail = match.email;
        targetProfile = {
          name: match.name,
          email: match.email,
          avatarUrl: match.avatarUrl || match.image,
          title: match.title || match.department,
        };
      } else if (!targetEmail.includes("@")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Could not find any teammate or contact matching "${targetUserParam}". Please check the name or provide an email address.`,
            },
          ],
        };
      }

      if (!(await UserService.areTeammates(ctx.userId ?? "", [targetEmail]))) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Attendees must be registered members of your teams.",
            },
          ],
        };
      }

      const zone = await SchedulerService.resolveWindowZone(
        timezone,
        ctx.userId,
      );
      const dateStr = date ? date.split("T")[0] : zonedDate(new Date(), zone);
      const startOfDay = zonedMidnight(dateStr, zone);
      const endOfDay = zonedMidnight(addDays(dateStr, 1), zone);

      const currentEmail = currentUserProfile.email || "me@example.com";

      const loaded = await tryLoadRoomsAndBusy(
        startOfDay,
        endOfDay,
        [currentEmail, targetEmail],
        token,
      );
      if ("isError" in loaded) return loaded;
      const { rooms, busyByEmail } = loaded;
      const selectedRoom = rooms.find(
        (r) =>
          (roomId && String(r.id) === String(roomId)) ||
          (roomEmail && r.email.toLowerCase() === roomEmail.toLowerCase()),
      );

      const prefetchedBusy: { start: string; end: string }[] = [
        ...(busyByEmail.get(currentEmail.toLowerCase()) || []),
        ...(busyByEmail.get(targetEmail.toLowerCase()) || []),
        ...(selectedRoom?.busy || []),
      ];

      const slots = await SchedulerService.findSlots({
        eventTypeId: "custom",
        durationMinutes,
        startDate: startOfDay,
        endDate: endOfDay,
        timeZone: zone,
        attendees: [currentEmail, targetEmail],
        roomId,
        accessToken: token || undefined,
        prefetchedBusy,
      });

      const currentUserObj = {
        name: currentUserProfile.name || "You",
        email: currentEmail,
        busy: busyByEmail.get(currentEmail.toLowerCase()) || [],
      };
      const targetProfileWithBusy = {
        ...targetProfile,
        busy: busyByEmail.get(targetEmail.toLowerCase()) || [],
      };
      const mutualSlotsArr = slots.map((s) => ({ start: s.start, end: s.end }));

      const effectiveTitle =
        suggestedTitle ||
        `1:1 Sync: ${currentUserObj.name} & ${targetProfile.name}`;

      const markdown = buildScheduleComparisonMarkdown({
        currentUser: currentUserObj,
        targetUser: targetProfileWithBusy,
        dateStr,
        mutualSlots: mutualSlotsArr,
        durationMinutes,
        room: selectedRoom
          ? {
              name: selectedRoom.name,
              capacity: selectedRoom.capacity,
              email: selectedRoom.email,
            }
          : null,
        suggestedTitle: effectiveTitle,
      });

      const structuredContent = {
        currentUser: currentUserObj,
        targetUser: targetProfileWithBusy,
        dateStr,
        mutualSlots: mutualSlotsArr,
        durationMinutes,
        rooms,
        selectedRoomId: selectedRoom?.id || roomId,
        suggestedTitle: effectiveTitle,
        suggestedAgenda: suggestedAgenda || "",
      };

      const html = getScheduleUiHtml(structuredContent);

      return {
        content: [
          {
            type: "text",
            text: markdown,
          },
          {
            type: "resource",
            resource: {
              uri: "ui://calendar/schedule-comparison",
              mimeType: "text/html;profile=mcp-app",
              text: html,
            },
          },
        ],
        structuredContent,
      };
    },
  );
}
