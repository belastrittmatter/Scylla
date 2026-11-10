# Booking

Code paths: `src/services/booking.ts` `src/services/booking/**` `src/services/scheduler.ts` `src/services/rooms.ts` `src/actions/booking-actions.ts` `src/actions/schemas.ts` `src/services/api-schemas.ts` `src/app/api/bookings/**` `src/app/api/slots/**` `src/app/api/event-types/**` `src/app/api/rooms/**` `src/mcp/tools/booking-tools.ts` `src/mcp/tools/schedule-tools.ts` `src/mcp/tools/rooms-tools.ts` `src/mcp/tools/agenda-tools.ts` `src/components/calendar/calendar-add-dialog.tsx` `src/components/calendar/calendar-repeat-options.tsx` `src/components/calendar/calendar-cancel-prompt.tsx` `src/components/calendar/calendar-event-modal.tsx` `src/components/calendar/calendar-rooms-panel.tsx` `src/components/calendar/calendar-location-section.tsx` `src/constants/rooms.ts` `src/mock-data/rooms.ts` `src/db/seed.ts`

## Purpose

Create, reschedule and cancel meetings. Each booking is a `booking` row mirrored as a Google Calendar event (with Meet link) on the organizer's calendar. Also finds conflict-free slots and owns event types and the meeting-room catalog.

## Entry points

- Service facade: `src/services/booking.ts` (`BookingService`: `createBooking`, `reschedule`, `cancel`, `cancelSeries`, `cancelSeriesByBooking`, `getBookingById`, `getAgenda`, `canModify`).
- Helpers in `src/services/booking/`: `booking-query-service.ts` (alias-id lookup, agenda), `booking-series-service.ts` (series cancel), `booking-token-helper.ts` (`sanitizeBookingDescription`, `getOrganizerToken`, `normalizeAttendees`).
- `src/services/scheduler.ts` (`SchedulerService`: `findSlots`, event types, `getUserSchedule`, `bookingHasAttendee`); `src/services/rooms.ts` (`RoomService`).
- REST: `src/app/api/bookings/route.ts`, `bookings/[id]/route.ts`, `bookings/agenda/route.ts`, `slots/find/route.ts`, `event-types/route.ts`, `event-types/[slug]/route.ts`, `rooms/route.ts`, `rooms/sync/route.ts`.
- Server Actions: `src/actions/booking-actions.ts` (`createBookingAction`, `rescheduleBookingAction`, `cancelBookingAction`, `findSlotsAction`, `getAgendaAction`, `searchTeammatesAction`, `getRoomsAction`). Zod payloads: `src/actions/schemas.ts`.
- MCP: `book_meeting`, `reschedule_meeting`, `cancel_meeting` (`booking-tools.ts`); `find_common_meeting_slots`, `compare_schedules` (`schedule-tools.ts`); `list_meeting_rooms` (`rooms-tools.ts`); `list_event_types` (`agenda-tools.ts`).
- UI: `src/components/calendar/calendar-add-dialog.tsx` (expands recurring series client-side), `calendar-event-modal.tsx`; client wrapper `src/lib/api-client.ts`.

## Data

| Table          | Notes                                                                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `booking`      | `organizerUserId` required; `userId` ("calendar owner") never written by app code; `attendees` jsonb; `status` confirmed/cancelled; `gcalEventId` (+ `googleEventId`, MCP writes both) |
| `event_type`   | `slug` unique; `userId` null = system template; `requiresRoom`, `minNoticeHours`, `bookingHorizonDays`, `isActive` are not enforced                                                    |
| `schedule`     | `workingHours` jsonb, `timeZone` (used), `timezone` (duplicate, unused)                                                                                                                |
| `meeting_room` | `email` unique (Google upsert key); org-global catalog                                                                                                                                 |
| Unused         | `booking_attendee`, `schedule_rule`, `booking.googleMeetUrl`                                                                                                                           |

## Invariants

1. The organizer is always the authenticated caller. REST uses the session, actions ignore client `organizerUserId`, MCP uses `ctx.userId`. Only `NODE_ENV=test` lets REST take `body.organizerUserId`.
2. Only the organizer or calendar owner may reschedule/cancel one booking: `BookingService.canModify`. `reschedule()` and `cancel()` do NOT check it themselves; every caller must.
3. Series cancel is organizer-only (`booking-series-service.ts` always filters `organizerUserId = callerId`; stricter than `canModify`). LIKE patterns go through `escapeLike`.
4. A series is identified only by the server-owned marker `<!--series:<id>-->` appended to `booking.description`. `sanitizeBookingDescription` strips user-supplied markers (bounded passes, throws if one survives).
5. Google first, then DB, with compensation: if the insert fails after the Google event was created, the event is deleted with the organizer's token. `createBooking` accepts an `executor` (transaction); meeting-invite relies on it.
6. Unknown booking ids never reach Google (`cancel` throws "not found" first). Alias ids (`gcal-`, `attendee-<x>-`, `busy-<x>-`, raw gcal id) resolve to the stored row; mutations use `existing.id`.
7. Slot finding: all attendees must be registered teammates (checked by route, action and MCP tools, not by `findSlots`); Google free/busy uses only the caller's own account; working hours use each attendee's own `schedule.timeZone`; 15-minute grid aligned to epoch.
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
| Link project / event type | project team member / owner or template | REST `POST /api/bookings` only; MCP uses `resolveProject`                                                                                        |

## Gotchas

- Known issue (unfixed): `createBookingAction` skips the project-membership and event-type-ownership checks that `POST /api/bookings` enforces; no reschedule path validates `projectId`.
- Known issue (unfixed): MCP `book_meeting` bypasses `BookingService.createBooking` (direct `GoogleCalendarService.createEvent` + `db.insert`): no room active/capacity check, no series support, no Google rollback on DB failure.
- Known issue (unfixed): `GET /api/event-types/[slug]` has no handler-level session check (the proxy supplies it), falls back to a fabricated host ("Alex Rivera") and exposes the host email. Unused by the UI.
- Known issue (unfixed): `list_event_types` returns all users' event types when `ctx.userId` is undefined (agent-only session).
- Known issue (unfixed): `GoogleCalendarService.updateEvent` fakes success on 403/429 (always in test), so DB and Google drift silently after reschedule. `cancel`/`cancelSeries` also swallow Google delete failures.
- Organizer without a Google account: `getOrganizerToken` returns undefined and `GoogleCalendarService.getAccessToken(undefined)` falls back to server env credentials (event lands on the server account's calendar).
- Recurring series are expanded client-side as N independent bookings sharing a `seriesId`; no server entity, no transaction. The client's `?singleOnly=true` is ignored by the route.
- `booking.userId` is never set, so the owner branch of `canModify` is effectively test-only.
- `getAgenda` uses UTC day bounds and filters in JS; default timezone is `Asia/Ho_Chi_Minh` across scheduler and MCP tools (hard-coded `+07:00` for date-only inputs).
- MCP schedule tools pass `eventTypeId: "custom"` (silently not found). Event-type slug creation is read-then-insert and races to a 500.
- Reschedule does not re-check room capacity or conflicts and updates Google before the DB.

## Covering tests

- `tests/services/domain-services.test.ts`, `tests/services/api-schemas.test.ts`, `tests/db/seed.test.ts`
- `tests/security/issue-95-series-isolation.test.ts`, `tests/security/issue-96-proxy-routes.test.ts`, `tests/security/issue-99-team-task-mcp.test.ts`
- `tests/actions/booking-access.test.ts`, `tests/actions/server-actions.test.ts`, `tests/actions/search-scoping.test.ts`, `tests/actions/anonymous-actions.test.ts`
- `tests/api/routes.test.ts`, `tests/api/mcp-tools.test.ts`, `tests/api/proxy.test.ts`, `tests/client/api-client.test.ts`
- Helper: `tests/test-utils/mock-fetch-router.ts`

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (session-only identity, shared `canModify`)
- `docs/adr/0002-proxy-session-verification.md` (teammate scoping, caller's own Google token)
- See also `docs/domains/meeting-invite.md`, `docs/domains/calendar-google-sync.md`
