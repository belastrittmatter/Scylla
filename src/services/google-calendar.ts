/**
 * Google Calendar & Directory API facade.
 *
 * Implementation lives in `./google-calendar/*`; this static class keeps the
 * historical `GoogleCalendarService.x()` API so importers and test spies
 * (`spyOn(GoogleCalendarService, "getFreeBusy")`) keep working.
 */

import { clearCache } from "./google-calendar/directory-cache";
import {
  isConfigured,
  isMock,
  isMockMode,
  fetchWithMock,
} from "./google-calendar/transport";
import { refreshAccountToken, getAccessToken } from "./google-calendar/tokens";
import { parseGoogleRoom, parseGoogleUser } from "./google-calendar/parsers";
import {
  getCalendarMetadata,
  resolveAttendeeInfo,
  listResourceRooms,
} from "./google-calendar/directory-rooms";
import { searchDirectoryUsers } from "./google-calendar/directory-users";
import { getFreeBusy } from "./google-calendar/freebusy";
import {
  getTrackedEventIds,
  trackEvent,
  clearTrackedEvents,
  cleanupTrackedEvents,
  createEvent,
  updateEvent,
  deleteEvent,
  getEvent,
} from "./google-calendar/events";
import { listEvents } from "./google-calendar/events-list";

export { GoogleApiError } from "./google-calendar/event-helpers";
export type {
  ResourceRoom,
  DirectoryUser,
  FreeBusyInterval,
  CreateEventInput,
  UpdateEventInput,
  CalendarEventAttendee,
  CalendarEventResult,
  DeleteEventResult,
  GoogleEventSummary,
} from "./google-calendar/types";

export class GoogleCalendarService {
  public static clearCache = clearCache;
  public static isConfigured = isConfigured;
  public static isMock = isMock;
  public static isMockMode = isMockMode;
  public static fetchWithMock = fetchWithMock;
  public static getTrackedEventIds = getTrackedEventIds;
  public static trackEvent = trackEvent;
  public static clearTrackedEvents = clearTrackedEvents;
  public static cleanupTrackedEvents = cleanupTrackedEvents;
  public static refreshAccountToken = refreshAccountToken;
  public static getAccessToken = getAccessToken;
  public static parseGoogleRoom = parseGoogleRoom;
  public static parseGoogleUser = parseGoogleUser;
  public static getCalendarMetadata = getCalendarMetadata;
  public static resolveAttendeeInfo = resolveAttendeeInfo;
  public static listResourceRooms = listResourceRooms;
  public static searchDirectoryUsers = searchDirectoryUsers;
  public static getFreeBusy = getFreeBusy;
  public static createEvent = createEvent;
  public static updateEvent = updateEvent;
  public static deleteEvent = deleteEvent;
  public static getEvent = getEvent;
  public static listEvents = listEvents;
}
