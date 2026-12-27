import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReleaseSummary } from "../releases/api";
import {
  buildCalendar,
  nextDate,
  ownReleases,
  todayIso,
  weekFrom,
  type CalendarEntry,
} from "./calendar";

type Destination = ReleaseSummary["destinations"][number];

const dest = (
  code: string,
  planned_on: string | null,
  status: Destination["status"] = "not_started",
): Destination => ({ code, planned_on, status, done_count: 0, total_count: 12 });

const release = (
  version: string,
  destinations: Destination[],
  overrides: Partial<ReleaseSummary> = {},
): ReleaseSummary => ({
  version,
  branch: version,
  status: "planning",
  owner: { id: "u-sam", display_name: "Sam Okafor" },
  component_count: 0,
  unmerged_pr_count: 0,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
  completed_at: null,
  destinations,
  ...overrides,
});

const TODAY = "2027-01-05"; // a Tuesday
const names = (entries: CalendarEntry[]) =>
  entries.map((e) => `${e.release.version} ${e.destination.code}`);
const dates = (releases: ReleaseSummary[], today: string) =>
  buildCalendar(releases, today).weeks.map((w) => w.map((d) => d.date));

afterEach(() => vi.unstubAllEnvs());

describe("buildCalendar", () => {
  it("shows Monday to Friday of this week and the next two", () => {
    const weeks = dates([], TODAY);
    expect(weeks.map((w) => w[0])).toEqual(["2027-01-04", "2027-01-11", "2027-01-18"]);
    expect(weeks.map((w) => w.length)).toEqual([5, 5, 5]);
    expect(weeks[0][4]).toBe("2027-01-08");
  });

  it("starts a Sunday's week on the Monday before it", () => {
    expect(dates([], "2027-01-10")[0][0]).toBe("2027-01-04");
    expect(dates([], "2027-01-11")[0][0]).toBe("2027-01-11");
  });

  it("adds weekend days to every week only when one is used", () => {
    const saturday = release("2932", [dest("US", "2027-01-16")]);
    expect(dates([saturday], TODAY).map((w) => w.length)).toEqual([6, 6, 6]);
    const sunday = release("2932", [dest("US", "2027-01-24")]);
    expect(dates([sunday], TODAY).map((w) => w.length)).toEqual([7, 7, 7]);
    const afterwards = release("2932", [dest("US", "2027-01-30")]);
    expect(dates([afterwards], TODAY).map((w) => w.length)).toEqual([5, 5, 5]);
  });

  it.each(["Europe/London", "Australia/Sydney", "America/New_York"])(
    "has each day once and in order across clock changes in %s",
    (zone) => {
      vi.stubEnv("TZ", zone);
      // Fails if the runner ignores TZ, which would make the rest prove nothing.
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
      for (const today of ["2026-03-05", "2026-03-26", "2026-09-29", "2026-10-22"]) {
        const sunday = new Date(`${dates([], today)[0][0]}T00:00:00Z`);
        sunday.setUTCDate(sunday.getUTCDate() + 6);
        const used = release("1", [dest("EU", sunday.toISOString().slice(0, 10))]);
        const days = dates([used], today).flat();
        expect(days).toHaveLength(21);
        days.forEach((day, i) => {
          const expected = new Date(`${days[0]}T00:00:00Z`);
          expected.setUTCDate(expected.getUTCDate() + i);
          expect(day).toBe(expected.toISOString().slice(0, 10));
        });
      }
    },
  );

  it("marks today, and says a date has passed only when it isn't done", () => {
    const { weeks } = buildCalendar(
      [
        release("2931", [
          dest("AU", "2027-01-04"),
          dest("EU", "2027-01-04", "completed"),
          dest("UK", "2027-01-04", "failed_attention"),
          dest("US", TODAY),
        ]),
      ],
      TODAY,
    );
    expect(weeks.flat().filter((d) => d.isToday)).toHaveLength(1);
    expect(weeks[0][1].isToday).toBe(true);
    expect(weeks[0][0].entries.map((e) => [e.destination.code, e.overdue])).toEqual([
      ["AU", true],
      ["EU", false],
      ["UK", true],
    ]);
    expect(weeks[0][1].entries[0].overdue).toBe(false);
  });

  it("keeps completed releases, so past weeks show what went out, but not cancelled ones", () => {
    const { weeks } = buildCalendar(
      [
        release("1", [dest("EU", TODAY, "completed")], { status: "completed" }),
        release("2", [dest("EU", TODAY)], { status: "cancelled" }),
      ],
      TODAY,
    );
    expect(names(weeks[0][1].entries)).toEqual(["1 EU"]);
  });

  it("moves by whole weeks, back and forward", () => {
    const first = (moved: number) =>
      buildCalendar([], TODAY, moved).weeks.map((w) => w[0].date);
    expect(first(-1)).toEqual(["2026-12-28", "2027-01-04", "2027-01-11"]);
    expect(first(-2)[0]).toBe("2026-12-21");
    expect(first(1)).toEqual(["2027-01-11", "2027-01-18", "2027-01-25"]);
  });

  it("judges today and past dates by the real day, whichever weeks are shown", () => {
    const list = [release("2925", [dest("US", "2026-12-22"), dest("EU", TODAY)])];
    const back = buildCalendar(list, TODAY, -2);
    expect(back.weeks[0][1].entries[0].overdue).toBe(true);
    expect(back.weeks[2][1].isToday).toBe(true);
    const ahead = buildCalendar(list, TODAY, 1);
    expect(ahead.weeks.flat().some((d) => d.isToday)).toBe(false);
    expect(ahead.empty).toBe(true);
  });

  it("names its first and last day, the Sunday even when weekends are left out", () => {
    expect(buildCalendar([], TODAY)).toMatchObject({
      start: "2027-01-04",
      end: "2027-01-24",
    });
  });

  it("orders a day by version as a number, then by code", () => {
    const { weeks, empty } = buildCalendar(
      [
        release("2.10", [dest("EU", TODAY)]),
        release("2.9", [dest("US", TODAY), dest("AU", TODAY)]),
      ],
      TODAY,
    );
    expect(names(weeks[0][1].entries)).toEqual(["2.9 AU", "2.9 US", "2.10 EU"]);
    expect(empty).toBe(false);
  });
});

describe("weekFrom", () => {
  const week = (query: string) => weekFrom(new URLSearchParams(query));

  it("reads how many weeks the address has moved the calendar", () => {
    expect(week("")).toBe(0);
    expect(week("week=3")).toBe(3);
    expect(week("week=-12")).toBe(-12);
  });

  it("shows this week for anything else", () => {
    for (const query of ["week=", "week=soon", "week=1.5", "week=1e9", "week=99999"]) {
      expect(week(query)).toBe(0);
    }
  });
});

describe("todayIso", () => {
  it.each(["Europe/London", "Australia/Sydney", "America/New_York"])(
    "is the reader's own day in %s",
    (zone) => {
      vi.stubEnv("TZ", zone);
      expect(todayIso(new Date(2027, 0, 5, 0, 30))).toBe("2027-01-05");
      expect(todayIso(new Date(2027, 0, 5, 23, 30))).toBe("2027-01-05");
    },
  );
});

describe("ownReleases", () => {
  it("is the person's open releases, soonest first, then those without a date", () => {
    const other = { owner: { id: "u-priya", display_name: "Priya Shah" } };
    const list = [
      release("5", []),
      release("4", [dest("EU", "2027-01-20")]),
      release("3", [dest("EU", "2027-01-02", "completed"), dest("US", "2027-01-07")]),
      release("2", [dest("EU", "2027-01-06")], other),
      release("1", [dest("EU", "2027-01-06")], { status: "completed" }),
    ];
    expect(ownReleases(list, "u-sam").map((r) => r.version)).toEqual(["3", "4", "5"]);
  });

  it("takes the soonest date still to do", () => {
    expect(nextDate(release("1", [dest("EU", null)]))).toBeNull();
    expect(
      nextDate(
        release("1", [
          dest("AU", "2027-01-09"),
          dest("EU", "2027-01-02", "completed"),
          dest("US", "2027-01-07"),
        ]),
      ),
    ).toBe("2027-01-07");
  });
});
