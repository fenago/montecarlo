import { describe, expect, it } from "vitest";
import { inWindow } from "./dates";

describe("inWindow", () => {
  const w = { start: "2026-10-01", end: "2026-12-31" };
  it("compares at the coarser precision", () => {
    expect(inWindow("2026-10", w)).toBe(true);
    expect(inWindow("2026-12", w)).toBe(true);
    expect(inWindow("2026-09", w)).toBe(false);
    expect(inWindow("2027-01", w)).toBe(false);
    expect(inWindow("2026-10-15", { start: "2026-10", end: "2026-11" })).toBe(true);
    expect(inWindow("2026-12-01", { start: "2026-10", end: "2026-11" })).toBe(false);
  });
  it("is inclusive and start is optional", () => {
    expect(inWindow("2026-12-31", w)).toBe(true);
    expect(inWindow("2026-10-01", w)).toBe(true);
    expect(inWindow("2020-01-01", { end: "2026-12-31" })).toBe(true);
  });
  it("handles years and other formats", () => {
    expect(inWindow("2026", w)).toBe(true);
    expect(inWindow(2025, w)).toBe(false);
    expect(inWindow("Nov 2026", w)).toBe(true);
  });
  it("treats unparseable, blank and missing cells as outside", () => {
    expect(inWindow("soon", w)).toBe(false);
    expect(inWindow("", w)).toBe(false);
    expect(inWindow(null, w)).toBe(false);
    expect(inWindow(undefined, w)).toBe(false);
  });
});
