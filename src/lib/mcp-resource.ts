/**
 * Single source for the auth server origin and the MCP resource identifier (RFC 9728/8707),
 * so discovery, token audience and the route's audience check never disagree.
 * BETTER_AUTH_URL wins (it is better-auth's baseURL/issuer); NEXT_PUBLIC_APP_URL is the fallback.
 */
export function getAuthBaseUrl(): string {
  return (
    process.env.BETTER_AUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000"
  );
}

export function getMcpResourceUrl(): string {
  return `${getAuthBaseUrl()}/api/mcp`;
}
