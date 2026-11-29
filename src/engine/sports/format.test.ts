import { describe, expect, it } from "vitest";
import { formatAsOfDate } from "./format";

describe("formatAsOfDate", () => {
  it("formats ISO dates and timestamps as 'Mon D, YYYY' in UTC", () => {
    expect(formatAsOfDate("2025-11-29")).toBe("Nov 29, 2025");
    expect(formatAsOfDate("2025-01-05T23:59:00Z")).toBe("Jan 5, 2025");
    expect(formatAsOfDate("2026-12-31T23:30:00.000Z")).toBe("Dec 31, 2026");
  });
  it("returns anything unparseable unchanged", () => {
    expect(formatAsOfDate("")).toBe("");
    expect(formatAsOfDate("last week")).toBe("last week");
  });
});
