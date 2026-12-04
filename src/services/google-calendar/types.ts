export interface ResourceRoom {
  id: string;
  name: string;
  email: string;
  capacity: number;
  features: string[];
  building?: string;
  floor?: string;
  description?: string;
  officeLocation?: string;
}

export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  image?: string;
  title?: string;
  department?: string;
}

export interface FreeBusyInterval {
  start: string;
  end: string;
}

export interface CreateEventInput {
  title?: string;
  summary?: string;
  description?: string;
  start: Date | string;
  end: Date | string;
  attendees?: Array<
    string | { email: string; name?: string; responseStatus?: string }
  >;
  roomEmail?: string;
  calendarId?: string;
  conference?: boolean;
  accessToken?: string;
}

export interface UpdateEventInput {
  title?: string;
  summary?: string;
  description?: string;
  start?: Date | string;
  end?: Date | string;
  attendees?: Array<
    string | { email: string; name?: string; responseStatus?: string }
  >;
  roomEmail?: string;
  calendarId?: string;
  accessToken?: string;
}

export interface CalendarEventAttendee {
  email: string;
  name?: string;
  responseStatus?: string;
  resource?: boolean;
}

export interface CalendarEventResult {
  id: string;
  status: string;
  summary?: string;
  description?: string;
  location?: string;
  meetingUrl?: string;
  hangoutsLink?: string;
  htmlLink?: string;
  start: { dateTime: string };
  end: { dateTime: string };
  attendees: CalendarEventAttendee[];
  roomEmail?: string;
  transparency?: string;
  eventType?: string;
  isAllDay?: boolean;
}

export interface DeleteEventResult {
  success: boolean;
  id: string;
}

/** The fields of a raw Google event that callers check before changing it. */
export interface GoogleEventSummary {
  id: string;
  status?: string;
  organizer?: { email?: string; self?: boolean };
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}
