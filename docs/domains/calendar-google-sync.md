# Calendar and Google sync

Code paths: `src/services/google-calendar.ts` `src/services/google-calendar/**` `src/app/api/calendar/**` `src/services/calendar/**` `src/services/google-account.ts` `src/utils/calendar-sync-reconciler.ts` `src/utils/calendar-event-tracker.ts` `src/utils/mock-google-calendar.ts` `src/utils/mock-google-calendar-data.ts` `src/utils/calendar-utils.ts` `src/app/(auth)/calendar/**` `src/components/calendar/**` `src/components/settings/settings-calendar-*.tsx` `src/hooks/use-calendar-settings.ts` `src/constants/calendar.ts` `src/mock-data/calendar-events.ts` `src/mcp/tools/agenda-tools.ts` `src/mcp/context.ts` `scripts/cleanup-test-calendar.ts`

## Purpose

Wraps every Google Calendar, Admin Directory and People API call (tokens, refresh, mock mode, events, free/busy, rooms, directory users) and builds the unified calendar view (Google events + attendee overlays + DB bookings) plus busy overlays. Reconciles DB bookings whose Google event was deleted.

## Entry points

- `src/services/google-calendar.ts` (`GoogleCalendarService`, static facade over every Google API call; implementation in `src/services/google-calendar/`, one module per concern). Import from the facade, never the inner modules, so `spyOn(GoogleCalendarService, ...)` in tests keeps working.
- `src/app/api/calendar/route.ts` (unified view + reconciler) and `src/utils/calendar-sync-reconciler.ts`.
- `src/components/reui/event-calendar/` is vendored. Tests to start from: `tests/services/google-calendar.test.ts`, `tests/services/calendar-sync-reconciler.test.ts`.

## Data

No calendar-specific tables. Google is the source of truth for events; the DB is the source of truth for bookings.

- `account` (`providerId = "google"`) holds the tokens; `refreshAccountToken` writes refreshed values back.
- The reconciler sets `booking.status='cancelled'`, `cancellationReason='Deleted on Google Calendar'`.

## Invariants

1. User data is read with that user's own token, never server credentials. Callers must pass an `accountRecord`/token: `getAccessToken(undefined)` still falls back to env credentials. `src/mcp/context.ts` returns `null` instead of a server token (mock mode excepted).
2. Mock isolation: `isMockMode()` is true with `CALENDAR_MOCK_MODE=true` or `NODE_ENV/BUN_ENV=test` unless `CALENDAR_FORCE_LIVE=true`. A non-native `globalThis.fetch` (the test router) takes precedence over the built-in mock.
3. Events created by this process are tracked (`CalendarEventTracker`) for test teardown; `deleteEvent` untracks.
4. The directory cache is keyed per account (`user:`/`account:`/`token:` hash, else `anonymous`) to prevent cross-tenant leaks.
5. `GET /api/calendar` requires a session. `?userId=<other>` is allowed only for teammates and changes only working hours/zone; events come from the caller's Google account and the caller's bookings.
6. Reconciler: runs only when the primary `listEvents` succeeded; considers non-cancelled bookings organized by the account owner with a Google event id; cancels when Google reports `status: cancelled`, or when the booking lies entirely inside `[timeMin, timeMax]` and its id is absent from the active Google ids.
7. Merge: a DB booking matching a Google event (same id, gcal id, <=60s start/end with similar title, or equal meeting URL) replaces it under the DB booking id, so edits go through `/api/bookings/[id]`.
8. Event id namespaces in the view: `gcal-<googleId>`, `attendee-<email>-<googleId>`, `busy-<email>-<startIso>`, bare UUID (booking). `booking-query-service.ts` and the reconciler depend on these prefixes.
9. Busy query limits: range <= 62 days, <= 50 entries per list, user ids filtered to teammates, explicit emails only for teammates or exact `@resource.calendar.google.com`, Google intervals >= 24h dropped.

## Authorization model

| Action                              | Who                                     | Enforced by                                              |
| ----------------------------------- | --------------------------------------- | -------------------------------------------------------- |
| View unified calendar               | self                                    | `resolveUserId` in `src/app/api/calendar/route.ts`       |
| Another user's working hours        | teammate                                | `UserService.getTeammateIds`                             |
| Busy overlays                       | teammates and rooms                     | `handleBusyQuery` filters                                |
| MCP `get_my_agenda`                 | own primary calendar                    | `verifyScope(ctx, "calendar.readonly")` + caller's token |
| Attendee overlay (`attendeeEmails`) | any address the caller's token can read | none at app level (see Gotchas)                          |

## Gotchas

- Known issue (unfixed): `listEvents` does not paginate and `/api/calendar` requests `maxResults: 100` with `showDeleted: true`. With >100 events in the window the reconciler can mark live bookings cancelled. Same truncation in `get_my_agenda`.
- Known issue (unfixed): `GET /api/calendar?attendeeEmails=` has no teammate restriction (unlike `/api/calendar/busy`); Google ACLs are the only guard.
- Known issue (unfixed): `/api/calendar` loads every user and all rooms from the DB to build name/avatar maps (cross-tenant in-memory read).
- Known issue (unfixed): process-global caches: `hasAdminApiPermission` (one 403 disables admin lookups for all users until restart; `clearCache()` does not reset it) and `cachedRooms` (180s TTL, not per account).
- Known issue (unfixed): `updateEvent` fakes success on 403/429 (see `booking.md`).
- The reconciler runs only as a side effect of `GET /api/calendar`: no webhook, no background job, no DB -> Google direction.
- All-day events get an extra day (Google's exclusive end date mapped to `T23:59:59Z`); start uses UTC.
- Two unrelated functions are named `normalizeAttendees` (`google-calendar/event-helpers.ts` vs `booking-token-helper.ts`).
- Default ranges use server-local time; display assumes `Asia/Ho_Chi_Minh`.
- The mock event store is module-global; call `resetMockEvents()` and `GoogleCalendarService.clearCache()` in tests. Mock free/busy is always empty.
- Sign-in requests the Google scopes `calendar.events`, `calendar.readonly` and the Admin Directory rooms scope (`src/lib/auth.ts`).

## Related ADRs

- `docs/adr/0002-proxy-session-verification.md` (no server-credential fallback, teammate scoping)
- `docs/adr/0004-google-only-sign-in.md`, `docs/adr/0005-account-linking-invited-users.md`
- See also `docs/domains/booking.md`, `docs/domains/auth.md`
