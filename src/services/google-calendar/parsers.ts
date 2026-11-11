import type { ResourceRoom, DirectoryUser } from "./types";

/**
 * Helper to format a clean room object from Google Workspace email and displayName.
 */
export function parseGoogleRoom(
  email: string,
  displayName?: string,
  rawCapacity?: number,
  rawDescription?: string,
  buildingId?: string,
  floorName?: string,
): ResourceRoom {
  const rawName = displayName || email.split("@")[0];

  // Extract capacity from parentheses, e.g. "(6)" or "(14 seats)"
  const capMatch = rawName.match(/[\(\[]\s*(\d+)\s*(?:seats|chỗ|p)?\s*[\)\]]/i);
  let capacity = capMatch ? parseInt(capMatch[1], 10) : 10;
  if (
    typeof rawCapacity === "number" &&
    !isNaN(rawCapacity) &&
    rawCapacity > 0
  ) {
    capacity = rawCapacity;
  }

  let cleanName = rawName;
  let building = buildingId || "Main Office";
  let floor: string | undefined = floorName || undefined;

  // Handle common room patterns: "HQ-1-Kaunas (6)" -> name: "Kaunas", building: "HQ", floor: "1"
  if (rawName.includes("-")) {
    const parts = rawName.split("-").map((p) => p.trim());
    if (parts.length >= 3) {
      if (!buildingId) building = parts[0];
      if (!floorName) floor = parts[1];
      cleanName = parts
        .slice(2)
        .join(" - ")
        .replace(/[\(\[]\s*\d+.*[\)\]]/g, "")
        .trim();
    } else if (parts.length === 2) {
      if (!buildingId) building = parts[0];
      cleanName = parts[1].replace(/[\(\[]\s*\d+.*[\)\]]/g, "").trim();
    }
  } else {
    cleanName = rawName.replace(/[\(\[]\s*\d+.*[\)\]]/g, "").trim();
  }

  // If cleanName is still a raw resource id like "c_18821snvgh0hqjibhbbvs85fdli9q"
  if (cleanName.startsWith("c_") && cleanName.length > 15) {
    cleanName = "Meeting Room";
  }

  // Determine office location from buildingId, rawName, email, or description
  let officeLocation = "hcm";
  const locationSearchStr =
    `${buildingId || ""} ${building} ${rawName} ${email} ${rawDescription || ""}`.toLowerCase();
  if (
    locationSearchStr.includes("-dn") ||
    locationSearchStr.includes("_dn") ||
    locationSearchStr.endsWith("dn") ||
    locationSearchStr.includes("da nang") ||
    locationSearchStr.includes("danang")
  ) {
    officeLocation = "dn";
  } else if (
    locationSearchStr.includes("-hcm") ||
    locationSearchStr.includes("_hcm") ||
    locationSearchStr.endsWith("hcm") ||
    locationSearchStr.includes("hcm") ||
    locationSearchStr.includes("saigon") ||
    locationSearchStr.includes("ho chi minh")
  ) {
    officeLocation = "hcm";
  }

  // Dynamic features extraction
  const featuresSet = new Set<string>(["video-conference"]);
  const fullFeatureStr = `${rawName} ${rawDescription || ""}`.toLowerCase();
  if (
    fullFeatureStr.includes("tv") ||
    fullFeatureStr.includes("display") ||
    fullFeatureStr.includes("screen")
  ) {
    featuresSet.add("tv");
  }
  if (fullFeatureStr.includes("projector")) {
    featuresSet.add("projector");
  }
  if (
    fullFeatureStr.includes("whiteboard") ||
    fullFeatureStr.includes("bảng")
  ) {
    featuresSet.add("whiteboard");
  }

  const desc =
    rawDescription ||
    `${building}${floor ? ` • Floor ${floor}` : ""} • ${capacity} seats`;

  return {
    id: email,
    name: cleanName || rawName,
    email,
    capacity,
    building,
    floor,
    officeLocation,
    features: Array.from(featuresSet),
    description: desc,
  };
}

/**
 * Helper to format a clean teammate object from Google Workspace email and displayName.
 */
export function parseGoogleUser(
  email: string,
  displayName?: string,
  image?: string,
  title?: string,
  department?: string,
): DirectoryUser {
  let cleanName = displayName?.trim();
  if (!cleanName || cleanName.toLowerCase() === email.toLowerCase()) {
    const localPart = email.split("@")[0];
    cleanName = localPart
      .split(/[._-]/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(" ");
  }

  return {
    id: email,
    name: cleanName || email,
    email,
    image,
    title: title || department || "Teammate",
    department,
  };
}

/**
 * Filters directory users by name, email, title or department substring.
 * An email-like query with no exact match is appended as a synthetic user.
 */
export function filterDirectoryUsers(
  users: DirectoryUser[],
  q: string,
): DirectoryUser[] {
  if (!q) return users;
  const lowerQuery = q.toLowerCase();
  const filtered = users.filter(
    (u) =>
      u.name.toLowerCase().includes(lowerQuery) ||
      u.email.toLowerCase().includes(lowerQuery) ||
      (u.title && u.title.toLowerCase().includes(lowerQuery)) ||
      (u.department && u.department.toLowerCase().includes(lowerQuery)),
  );
  if (
    q.includes("@") &&
    !filtered.some((u) => u.email.toLowerCase() === lowerQuery)
  ) {
    return [...filtered, parseGoogleUser(q)];
  }
  return filtered;
}
