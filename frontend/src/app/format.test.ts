import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDay, formatPlannedDate, formatStepStamp } from "./format";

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

describe("formatStepStamp", () => {
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 20));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the day even when the step changed today", () => {
    const at = new Date(2026, 11, 10, 18, 18);
    expect(formatStepStamp(at.toISOString())).toBe(
      `${short.format(at)} ${clock.format(at)}`,
    );
  });

  it("names the year when it is not the current one", () => {
    const at = new Date(2025, 11, 31, 23, 59);
    expect(formatStepStamp(at.toISOString())).toBe(
      `${full.format(at)} ${clock.format(at)}`,
    );
  });
});
