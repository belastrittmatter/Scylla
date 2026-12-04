/**
 * True only for a complete address, never for a fragment like "alex@".
 * Same rule as /^[^\s@]+@[^\s@]+\.[^\s@]+$/ without its quadratic backtracking.
 */
export function isFullEmail(value: string): boolean {
  const at = value.indexOf("@");
  return (
    at > 0 &&
    at === value.lastIndexOf("@") &&
    !/\s/.test(value) &&
    // The domain needs a dot with at least one character on each side.
    value.slice(at + 2, -1).includes(".")
  );
}

function titleCaseWord(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Normalize a person's display name to "First Last".
 * Falls back to the email local part when the name is missing or is an email.
 */
export function formatPersonName(
  name?: string | null,
  email?: string | null,
): string {
  const trimmedName = (name ?? "").trim();
  let source = trimmedName;

  if (!source || isFullEmail(source)) {
    const mail = isFullEmail(source) ? source : (email ?? "").trim();
    source = isFullEmail(mail) ? mail.split("@")[0] : "";
  }

  if (!source) return "";

  if (source.includes(",")) {
    const [last, ...rest] = source.split(",");
    source = `${rest.join(" ")} ${last}`;
  }

  return source
    .split(/[\s._]+/)
    .filter(Boolean)
    .map(titleCaseWord)
    .join(" ");
}

/** Two-letter initials for an avatar fallback. */
export function getPersonInitials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join("")
    .toUpperCase();
}
