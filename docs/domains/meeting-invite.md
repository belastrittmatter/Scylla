# Meeting invite

Code paths: `src/services/meeting-invite.ts` `src/services/meeting-invite/**` `src/lib/validations/meeting-invite.ts` `src/app/api/meeting-invites/**` `src/app/book/**` `src/components/booking/**` `src/mcp/tools/invite-tools.ts`

## Purpose

A signed-in organizer creates a reusable public link (`/book/<slug>`) for a fixed-duration meeting with optional teammate members, a room and a guest allow-list. Unauthenticated guests see mutual free slots and book one; each booking becomes a normal `booking` row plus a Google event on the organizer's calendar.

## Entry points

- Service: `src/services/meeting-invite.ts` (`MeetingInviteService`: `generateSlug`, `createInvite`, `getInviteBySlug`, `listInvitesByOrganizer`, `getAvailableSlots`, `bookSlot`).
- Helpers: `src/services/meeting-invite/meeting-invite-slots.ts` (`findInviteSlots`, `getAvailableSlotsForInvite`), `meeting-invite-types.ts` (`MeetingInviteError`, `PublicInviteDetails`, `toPublicInviteDetails`).
- Validation: `src/lib/validations/meeting-invite.ts` (`inviteSlotsBodySchema`, `bookInviteBodySchema`).
- REST: `src/app/api/meeting-invites/route.ts` (POST create, GET own list: authenticated); `[slug]/route.ts`, `[slug]/slots/route.ts`, `[slug]/book/route.ts` (public).
- Page: `src/app/book/[slug]/page.tsx` (public); UI in `src/components/booking/` (`meeting-booking-client.tsx` calls `/slots` and `/book`).
- MCP: `create_shareable_booking_link` in `src/mcp/tools/invite-tools.ts`.

## Data

| Table / column                  | Notes                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `meeting_invite`                | `slug` unique (title slug + 8 hex from `randomBytes(4)`); `duration` default 30; `organizerUserId` |
| `memberEmails`, `allowedEmails` | jsonb, lower-cased; `isRestricted`; `locationType` meet/room; `roomId`; `isActive`                 |
| `bookingId`                     | legacy, no longer written (links are reusable)                                                     |
| Writes `booking`                | via `BookingService.createBooking(..., tx)`                                                        |

## Invariants

1. The organizer is the authenticated caller (REST `resolveUserId`, MCP `ctx.userId`); never read from a request body.
2. Members must be the organizer's registered teammates (`UserService.areTeammates`, 403), because their free/busy is effectively public through the slot list.
3. Unauthenticated callers only ever receive `toPublicInviteDetails`: no emails (organizer, members, `allowedEmails`, room), no `organizerUserId`, member ids are opaque (`member-<i>`), unregistered members are named "Guest". The book response is only `{id,title,startTime,endTime,meetingUrl,status}`.
4. Only offered slots can be booked: `bookSlot` recomputes `findInviteSlots` and requires exact start/end, the invite's duration and a future start.
5. Restricted invites (`isRestricted` with a non-empty allow-list): guest email must be on the list (case-insensitive) else 403.
6. No double-booking across invites: conflict check and insert run in one transaction under `pg_advisory_xact_lock` on `organizer:<id>` (and `room:<id>`), `lock_timeout` 10s; timeout maps to 409. Back-to-back is allowed.
7. If the transaction fails after the Google event was created, the event is deleted with the organizer's token.
8. Availability uses the organizer's Google account (guests have none). The guest's time zone never shifts the organizer's working hours; it only selects the guest's calendar day.
9. Public bodies are zod-validated; unknown keys (e.g. `organizerUserId`) are stripped. `MeetingInviteError.status` maps to the HTTP code, anything else is a generic 500.

## Authorization model

| Action             | Who                                          | Enforced by                                                                                                                               |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Create invite      | authenticated user; members within teammates | `resolveUserId` (REST), `verifyScope(ctx, "calendar.events")` (+ `rooms.reservation`) (MCP), `UserService.areTeammates` in `createInvite` |
| List own invites   | organizer                                    | `listInvitesByOrganizer(callerId)`                                                                                                        |
| View invite, slots | anyone (public)                              | projection `toPublicInviteDetails` only                                                                                                   |
| Book               | anyone; allow-listed email if restricted     | `bookSlot`                                                                                                                                |

The three `[slug]` routes and `/book/[slug]` are intentionally public and are not behind the proxy (`PROTECTED_API_PREFIXES` in `src/proxy.ts` excludes `/api/meeting-invites`).

## Gotchas

- Known issue (unfixed): no rate limit or captcha on the public book endpoint; each request can create a Google event and send an invite email to the guest address.
- Known issue (unfixed): `isRestricted: true` with an empty `allowedEmails` books like a public invite.
- Known issue (unfixed): `GET /api/meeting-invites/[slug]` does not check `isActive` (slots, book and the page do). Nothing can deactivate an invite today (no endpoint).
- Known issue (unfixed): REST create does not validate the room or the `rooms.reservation` scope; a bad `roomId` fails later in `createBooking` with a 500.
- Google is called inside the DB transaction while the advisory locks are held; concurrent bookers wait up to 10s, then get 409.
- The lock re-checks only organizer and room bookings. Members' bookings and Google busy are computed before the lock, so a member's concurrent booking can still overlap.
- Guest-supplied text (name, notes, email) is written into the organizer's Google event title/description (series markers are stripped).
- `getAvailableSlotsForInvite` searches `${date}T12:00Z +/- 24h`; zones beyond UTC+/-12 get a truncated day.
- Link base URL differs: REST trusts `Host` / `x-forwarded-proto`; MCP uses `NEXT_PUBLIC_APP_URL`. The MCP tool echoes `allowedEmails` back to the organizer's agent (not public, but mind it when changing the projection).
- MCP agents create links by the tool's `allowedGuestEmails` input; `isRestricted` is derived from it being non-empty.

## Covering tests

- `tests/security/issue-94-meeting-invites.test.ts` (auth, projection leaks, restricted, concurrency, rollback, time zones)
- `tests/api/meeting-invites.test.ts`
- `tests/api/mcp-tools.test.ts` ("create_shareable_booking_link")

## Related ADRs

- `docs/adr/0001-auth-hardening.md` (organizer binding, public projection, #94)
- `docs/adr/0005-account-linking-invited-users.md` (placeholder users from team invites)
- See also `docs/domains/booking.md`, `docs/domains/agent-mcp.md`
