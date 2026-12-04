import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDay, formatPlannedDate } from "./format";

// The viewer's locale decides the words, so expectations come from the same Intl options.
const short = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const full = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

describe("formatPlannedDate", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads like formatDay: no year in the current one", () => {
    expect(formatPlannedDate("2026-12-04")).toBe(short.format(new Date(2026, 11, 4)));
    expect(formatPlannedDate("2026-12-04")).toBe(
      formatDay(new Date(2026, 11, 4).toISOString()),
    );
    expect(formatPlannedDate("2026-12-04")).not.toContain("2026");
  });

  it("names the year when it is not the current one", () => {
    expect(formatPlannedDate("2027-01-15")).toBe(full.format(new Date(2027, 0, 15)));
    expect(formatPlannedDate("2027-01-15")).toContain("2027");
  });

  it("keeps the calendar day whatever the viewer's zone", () => {
    // new Date("2027-01-01") is UTC midnight, the previous day west of Greenwich.
    expect(formatPlannedDate("2027-01-01")).toBe(full.format(new Date(2027, 0, 1)));
    expect(formatPlannedDate("2026-12-31")).toBe(short.format(new Date(2026, 11, 31)));
  });

  it("returns text it cannot read as it is", () => {
    expect(formatPlannedDate("soon")).toBe("soon");
    expect(formatPlannedDate("2026-13-01")).toBe("2026-13-01");
  });
});
