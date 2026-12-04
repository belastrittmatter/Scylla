# Booking

Code paths: `src/services/booking.ts` `src/services/booking/**` `src/services/scheduler.ts` `src/services/rooms.ts` `src/actions/booking-actions.ts` `src/app/api/bookings/**` `src/app/api/slots/**` `src/app/api/event-types/**` `src/app/api/rooms/**` `src/mcp/tools/booking-tools.ts` `src/mcp/tools/booking-unmanaged.ts` `src/mcp/tools/schedule-tools.ts` `src/mcp/tools/rooms-tools.ts` `src/mcp/tools/agenda-tools.ts` `src/db/schema/booking.ts` `src/db/schema/rooms.ts`

## Purpose

Create, reschedule and cancel meetings. Each booking is a `booking` row mirrored as a Google Calendar event (with Meet link) on the organizer's calendar. Also finds conflict-free slots and owns event types and the meeting-room catalog.

## Entry points

- `src/services/booking.ts` (`BookingService` facade; helpers in `src/services/booking/`).
- `src/services/scheduler.ts` (`SchedulerService`: slots, event types, schedules).
- Tests to start from: `tests/security/issue-95-series-isolation.test.ts`, `tests/actions/booking-access.test.ts`, `tests/api/routes.test.ts`.

## Data

Schema: `src/db/schema/booking.ts` (`booking`, `event_type`, `schedule`), `src/db/schema/rooms.ts` (`meeting_room`). Not obvious from it:

- `booking.userId` ("calendar owner") is never written by app code (`canModify`'s owner branch is test-only). Older MCP rows also carry `googleEventId`; readers fall back to it.
- `event_type.userId` null = system template. `requiresRoom`, `minNoticeHours`, `bookingHorizonDays`, `isActive` are not enforced.
- `schedule.timeZone` is used; `schedule.timezone` is a duplicate and unused.
- Unused: `booking_attendee`, `schedule_rule`, `booking.googleMeetUrl`.

## Invariants

1. The organizer is always the authenticated caller. REST uses the session, actions ignore client `organizerUserId`, MCP uses `ctx.userId`. Only `NODE_ENV=test` lets REST take `body.organizerUserId`.
2. Only the organizer or calendar owner may reschedule/cancel one booking: `BookingService.canModify`. `reschedule()` and `cancel()` do NOT check it themselves; every caller must.
3. Series cancel is organizer-only (`booking-series-service.ts` always filters `organizerUserId = callerId`; stricter than `canModify`). LIKE patterns go through `escapeLike`.
4. A series is identified only by the server-owned marker `<!--series:<id>-->` appended to `booking.description`. `sanitizeBookingDescription` strips user-supplied markers (bounded passes, throws if one survives).
5. Google first, then DB, with compensation: if the insert fails after the Google event was created, the event is deleted with the organizer's token. `createBooking` accepts an `executor` (transaction); meeting-invite relies on it.
6. Unknown booking ids never reach Google (`cancel` throws "not found" first). Alias ids (`gcal-`, `attendee-<x>-`, `busy-<x>-`, raw gcal id) resolve to the stored row; mutations use `existing.id`.
7. Slot finding: all attendees must be registered teammates (checked by route, action and MCP tools, not by `findSlots`); Google free/busy uses only the caller's own account; working hours always use each attendee's own saved `schedule.timeZone` (else `Asia/Ho_Chi_Minh`); a date-only `startDate`/`endDate` is midnight in the explicit `timeZone`, else the caller's saved zone (`callerUserId`), else `Asia/Ho_Chi_Minh`; an invalid `timeZone` is rejected by `FindSlotsParamsSchema` (400 in REST); 15-minute grid aligned to epoch.
8. Room sync is admin-only (`user.role === "admin"`). Created event types are bound to the caller.

## Authorization model

| Action                    | Who                                     | Enforced by                                                                                                                                      |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create                    | any authenticated user (organizer)      | `resolveUserId` / `auth.api.getSession` (REST), `resolveActionUserId`, `verifyScope(ctx, "calendar.events")` (+ `rooms.reservation` with a room) |
| Reschedule / cancel one   | organizer or `booking.userId`           | `BookingService.canModify` (REST, actions, MCP `findOwnedBooking`)                                                                               |
| Cancel series             | organizer only                          | `BookingSeriesService`                                                                                                                           |
| Find slots                | caller + teammates                      | `UserService.areTeammates`                                                                                                                       |
| Agenda                    | self only                               | agenda route / `getAgendaAction`                                                                                                                 |
| Sync rooms                | `user.role === "admin"`                 | `src/app/api/rooms/sync/route.ts`                                                                                                                |
| Link project / event type | project team member / owner or template | project: `BookingService.canLinkProject` in `createBooking` and reschedule (REST, action); event type: REST `POST /api/bookings`                 |

## Gotchas

- Known issue (unfixed): `createBookingAction` skips the event-type-ownership check that `POST /api/bookings` enforces.
- MCP booking tools call `BookingService` (#148); they keep only nickname resolution, the `[Project]` prefix, scopes and formatting. An unresolvable `projectId` is an error; cancel uses the organizer's `primary` calendar. Event ids with no booking row take a raw Google path (`agent-mcp.md`).
- Rooms: `roomId` then `email`/`googleResourceEmail` lookup; unknown ids (unless `roomId===roomEmail`) and inactive rooms fail. Uncatalogued `roomEmail` requires `@resource.calendar.google.com` (`roomId` null).
- Event types are visible to their owner, the owner's teammates, and everyone for system templates (null owner): `SchedulerService.canViewEventTypesOf`, shared by `GET /api/event-types` and `GET /api/event-types/[slug]` (404 when hidden; `host` is `null` for templates or a missing owner).
- `SchedulerService.getEventTypes` requires a `userId`; `list_event_types` returns `isError` without one.
- `GoogleCalendarService.updateEvent` throws on any non-OK response, so a failed Google update aborts the reschedule before the DB write. A `roomEmail` without `attendees` reads the event's attendees and swaps only the room. `deleteEvent` treats 404/410 as already deleted; `cancel` throws on other failures (row stays active); `cancelSeries` swallows them. MCP returns only Google's status and reason.
- `DELETE /api/bookings/[id]` takes an optional cancellation `reason` (JSON body or `?reason=`, trimmed, 1-500 chars, else 400) and stores it in `cancellationReason`, also with `allSeries=true`.
- `reschedule`/`cancel` use `gcalEventId ?? googleEventId` and refuse without the organizer's Google token (except mock mode); `createBooking`/`cancelSeries` fall back to server credentials.
- Recurring series are expanded client-side as N independent bookings sharing a `seriesId`; no server entity, no transaction. The client's `?singleOnly=true` is ignored by the route.
- `getAgenda` uses UTC day bounds and filters in JS; default timezone is `Asia/Ho_Chi_Minh` across scheduler and MCP tools (hard-coded `+07:00` for date-only inputs).
- MCP schedule tools pass `eventTypeId: "custom"` (silently not found). Event-type slug creation is read-then-insert and races to a 500.
- Reschedule does not re-check room capacity or conflicts and updates Google before the DB.

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (session-only identity, shared `canModify`)
- `docs/adr/0002-proxy-session-verification.md` (teammate scoping, caller's own Google token)
- See also `docs/domains/meeting-invite.md`, `docs/domains/calendar-google-sync.md`
