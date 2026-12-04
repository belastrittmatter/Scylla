import { describe, expect, test } from "bun:test";
import { isFullEmail, formatPersonName } from "@/lib/format-person-name";
import {
  MAX_BOOKING_DESCRIPTION_LENGTH,
  SERIES_MARKER_REGEX,
  sanitizeBookingDescription,
} from "@/services/booking/booking-token-helper";

// Inputs that backtrack quadratically under the old regexes (seconds at 100k chars).
const LONG = 100_000;
const BUDGET_MS = 100;

function timed(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

describe("CWE-1333: email check runs in linear time", () => {
  test("long dotted non-email is rejected fast", () => {
    const evil = "a@" + ".".repeat(LONG) + " ";
    let result = true;
    expect(timed(() => (result = isFullEmail(evil)))).toBeLessThan(BUDGET_MS);
    expect(result).toBe(false);
    expect(timed(() => formatPersonName(evil, evil))).toBeLessThan(BUDGET_MS);
  });

  test("keeps the old accept/reject behaviour", () => {
    for (const ok of ["a@b.c", "test.user@example.com", "x@sub.example.co"]) {
      expect(isFullEmail(ok)).toBe(true);
    }
    for (const bad of [
      "",
      "alex",
      "alex@",
      "@b.c",
      "a@b",
      "a@.c",
      "a@b.",
      "a@@b.c",
      "a@b@c.d",
      "a b@c.d",
      "a@b.c ",
    ]) {
      expect(isFullEmail(bad)).toBe(false);
    }
  });
});

describe("CWE-1333: series marker matcher runs in linear time", () => {
  test("unterminated marker with a long whitespace run is fast", () => {
    const evil = "<!--series:" + " ".repeat(LONG);
    expect(timed(() => evil.replace(SERIES_MARKER_REGEX, ""))).toBeLessThan(
      BUDGET_MS,
    );
  });

  test("still strips padded and empty-id markers", () => {
    expect(sanitizeBookingDescription("a<!--  series:  x_1  -->b")).toBe("ab");
    expect(sanitizeBookingDescription("a<!--series:-->b")).toBe("ab");
    expect(sanitizeBookingDescription("a<!--series:   -->b")).toBe("ab");
    expect(sanitizeBookingDescription("a<!--SERIES:ab---->b")).toBe("ab");
  });

  test("rejects descriptions over the length limit before sanitising", () => {
    const tooLong = "x".repeat(MAX_BOOKING_DESCRIPTION_LENGTH + 1);
    expect(() => sanitizeBookingDescription(tooLong)).toThrow(/too long/i);
    const maxLen = "x".repeat(MAX_BOOKING_DESCRIPTION_LENGTH);
    expect(sanitizeBookingDescription(maxLen)).toBe(maxLen);
  });
});
