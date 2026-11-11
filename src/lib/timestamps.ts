/**
 * Safely parses any database timestamp string or Date object into a standard UTC ISO-8601 string ("...Z").
 * Prevents timezone shift bugs where database timestamps without timezone offsets (e.g. "YYYY-MM-DD HH:mm:ss.sss")
 * are inadvertently parsed using the server or browser's local timezone.
 */
export function parseDbTimestampToIso(
  val: string | Date | null | undefined,
): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  if (!String(val).trim()) return null;
  const ms = parseTimestampMs(val);
  return Number.isFinite(ms) && ms !== 0 ? new Date(ms).toISOString() : null;
}

/**
 * Safely parses a timestamp string or Date into epoch milliseconds in UTC.
 * If the input string lacks timezone info, treats it as UTC rather than local time.
 */
export function parseTimestampMs(
  val: string | number | Date | null | undefined,
): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  const str = String(val).trim();
  if (!str) return 0;
  const hasZone = str.endsWith("Z") || /[+-]\d{2}(:\d{2})?$/.test(str);
  return new Date(hasZone ? str : `${str.replace(" ", "T")}Z`).getTime();
}
