/**
 * The first instant of a YYYY-MM-DD date in `timeZone`: local midnight, or the
 * moment clocks jump forward when midnight does not exist (DST at 00:00).
 */
export function zonedMidnight(date: string, timeZone: string): Date {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const local = (ms: number) =>
    Object.fromEntries(
      format.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]),
    );
  const offsetAt = (ms: number) => {
    const p = local(ms);
    return (
      Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms
    );
  };

  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  // Second pass corrects for a DST change between UTC midnight and local midnight.
  let result = utcMidnight - offsetAt(utcMidnight - offsetAt(utcMidnight));
  const p = local(result);
  if (Date.UTC(p.year, p.month - 1, p.day) < utcMidnight) {
    // Landed on the previous day: use the pre-transition offset instead.
    result = utcMidnight - offsetAt(result);
  }
  return new Date(result);
}

/** `timeZone` when it is a valid IANA zone, else `fallback`. */
export function validTimeZone(timeZone: unknown, fallback = "UTC"): string {
  if (typeof timeZone !== "string" || !timeZone) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return fallback;
  }
}

/** The YYYY-MM-DD date `days` after `date` (calendar days, no zone involved). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** The YYYY-MM-DD date of `instant` in `timeZone`. */
export function zonedDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}
