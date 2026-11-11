export function parseAndValidateDate(
  dateStr: string | undefined | null,
  fieldName: string,
): Date | undefined | null {
  if (dateStr === undefined) return undefined;
  if (dateStr === null || dateStr.trim() === "") return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    throw new Error(
      `Invalid date format for ${fieldName}: '${dateStr}'. Expected ISO timestamp or YYYY-MM-DD.`,
    );
  }
  return d;
}
