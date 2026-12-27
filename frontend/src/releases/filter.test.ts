import { describe, expect, it } from "vitest";
import type { ReleaseStatus, ReleaseSummary } from "./api";
import { filterFrom, filterPath, matchesFilter, type ReleaseFilter } from "./filter";

const NOW = new Date("2027-01-05T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const release = (
  status: ReleaseStatus,
  completed_at: string | null = null,
): ReleaseSummary => ({
  version: "2931",
  branch: "2931",
  status,
  owner: { id: "u-sam", display_name: "Sam Okafor" },
  component_count: 0,
  unmerged_pr_count: 0,
  created_at: "2026-09-01T09:00:00Z",
  updated_at: "2026-09-01T09:00:00Z",
  completed_at,
  destinations: [],
});

const STATUSES: ReleaseStatus[] = [
  "planning",
  "ready",
  "in_progress",
  "completed",
  "cancelled",
];

const matching = (filter: ReleaseFilter) =>
  STATUSES.filter((s) => matchesFilter(release(s), filter, NOW));

describe("release filters", () => {
  it("matches every release, the open ones, or one status", () => {
    expect(matching("all")).toEqual(STATUSES);
    expect(matching("open")).toEqual(["planning", "ready", "in_progress"]);
    for (const status of STATUSES) expect(matching(status)).toEqual([status]);
  });

  it("counts a release as recent up to exactly 90 days after it completed", () => {
    const at = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
    const recent = (when: string | null) =>
      matchesFilter(release("completed", when), "recent", NOW);
    expect(recent(at(DAY))).toBe(true);
    expect(recent(at(90 * DAY))).toBe(true);
    expect(recent(at(90 * DAY + 1))).toBe(false);
    expect(recent(null)).toBe(false);
    expect(matchesFilter(release("ready"), "recent", NOW)).toBe(false);
  });

  it("reads back every address it writes", () => {
    for (const filter of ["all", "open", "recent", ...STATUSES] as ReleaseFilter[]) {
      const query = new URL(filterPath(filter), "https://example.com").search;
      expect(filterFrom(new URLSearchParams(query))).toBe(filter);
    }
    expect(filterPath("all")).toBe("/releases");
    expect(filterPath("open")).toBe("/releases?status=open");
    expect(filterPath("recent")).toBe("/releases?status=completed&since=90d");
  });

  it("shows every release for an address it doesn't recognise", () => {
    for (const query of [
      "",
      "status=nonsense",
      "status=",
      "status=recent",
      "since=90d",
    ]) {
      expect(filterFrom(new URLSearchParams(query))).toBe("all");
    }
  });

  it("ignores a since it doesn't recognise, or on another status", () => {
    expect(filterFrom(new URLSearchParams("status=completed&since=7d"))).toBe(
      "completed",
    );
    expect(filterFrom(new URLSearchParams("status=ready&since=90d"))).toBe("ready");
  });
});
