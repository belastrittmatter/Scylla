const DEFAULT_AUTH_BASE_URL = "http://localhost:3000";

export function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Single source for the auth server origin and the MCP resource identifier (RFC 9728/8707),
 * so discovery, token audience and the route's audience check never disagree.
 * BETTER_AUTH_URL wins (it is better-auth's baseURL/issuer); NEXT_PUBLIC_APP_URL is the fallback.
 */
export function getAuthBaseUrl(): string {
  return (
    normalizeOrigin(process.env.BETTER_AUTH_URL) ??
    normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) ??
    DEFAULT_AUTH_BASE_URL
  );
}

export function getMcpResourceUrl(): string {
  return `${getAuthBaseUrl()}/api/mcp`;
}
