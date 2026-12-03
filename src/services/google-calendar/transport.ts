import {
  isGoogleApiUrl,
  handleMockGoogleRequest,
} from "@/utils/mock-google-calendar";

/**
 * Determine whether live Google API credentials or access token are configured.
 */
export function isConfigured(accessToken?: string): boolean {
  if (accessToken) return true;
  if (process.env.GOOGLE_ACCESS_TOKEN) return true;
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN,
  );
}

/**
 * Helper retained for backward compatibility.
 * Indicates whether Google credentials or token are missing.
 */
export function isMock(accessToken?: string): boolean {
  return !isConfigured(accessToken);
}

/**
 * Checks whether mock mode is enforced.
 * Defaults to true in test environments (NODE_ENV=test or BUN_ENV=test) or when CALENDAR_MOCK_MODE=true,
 * unless CALENDAR_FORCE_LIVE=true is explicitly set.
 */
export function isMockMode(): boolean {
  if (process.env.CALENDAR_FORCE_LIVE === "true") return false;
  if (process.env.CALENDAR_MOCK_MODE === "true") return true;
  return process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";
}

/**
 * Dispatches fetch requests with automated mocking during test execution.
 */
export async function fetchWithMock(
  url: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const urlStr =
    typeof url === "string"
      ? url
      : url instanceof URL
        ? url.toString()
        : url.url;

  const isCustomFetch = !globalThis.fetch.toString().includes("[native code]");
  if (isCustomFetch) {
    return globalThis.fetch(url, init);
  }

  if (process.env.CALENDAR_FORCE_LIVE === "true") {
    return globalThis.fetch(url, init);
  }

  if (isMockMode() && isGoogleApiUrl(urlStr)) {
    return handleMockGoogleRequest(urlStr, init);
  }

  return globalThis.fetch(url, init);
}
