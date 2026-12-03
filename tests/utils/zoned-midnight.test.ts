import { describe, expect, test } from "bun:test";
import { zonedMidnight } from "@/utils/zoned-midnight";

describe("zonedMidnight", () => {
  test.each([
    ["2027-01-04", "UTC", "2027-01-04T00:00:00.000Z"],
    ["2027-01-04", "Asia/Ho_Chi_Minh", "2027-01-03T17:00:00.000Z"],
    ["2027-01-04", "America/New_York", "2027-01-04T05:00:00.000Z"],
    // Fall-back day: midnight exists once.
    ["2026-11-01", "America/New_York", "2026-11-01T04:00:00.000Z"],
  ])("%s in %s", (date, zone, iso) => {
    expect(zonedMidnight(date, zone).toISOString()).toBe(iso);
  });

  // Spring-forward at midnight: 00:00 does not exist, so the first valid instant (01:00) is used.
  test.each([
    ["2027-03-14", "America/Havana", "2027-03-14T05:00:00.000Z"],
    ["2027-09-05", "America/Santiago", "2027-09-05T04:00:00.000Z"],
  ])("%s in %s starts at the first valid instant", (date, zone, iso) => {
    const result = zonedMidnight(date, zone);
    expect(result.toISOString()).toBe(iso);
    const localDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
    }).format(result);
    expect(localDate).toBe(date);
  });
});
