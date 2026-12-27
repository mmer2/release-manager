import { STATUS_LABEL, type ReleaseStatus, type ReleaseSummary } from "./api";

/** What the releases list is narrowed to. Home's counts use the same rules as the list. */
export type ReleaseFilter = "all" | "open" | "recent" | ReleaseStatus;

export const FILTER_LABEL: Record<ReleaseFilter, string> = {
  all: "All",
  open: "Open",
  ...STATUS_LABEL,
  recent: "Completed in the last 90 days",
};

const RECENT = "90d";
const RECENT_MS = 90 * 24 * 60 * 60 * 1000;

/** Navigation state that opens the New release form on the Releases page. */
export const CREATE_STATE = { create: true } as const;

/** Still being worked on: not completed or cancelled. */
export function isOpenRelease(release: ReleaseSummary): boolean {
  return release.status !== "completed" && release.status !== "cancelled";
}

/** The filter in the address; anything unrecognised shows every release. */
export function filterFrom(params: URLSearchParams): ReleaseFilter {
  const status = params.get("status") ?? "";
  if (status === "completed" && params.get("since") === RECENT) return "recent";
  if (status === "open") return "open";
  return Object.hasOwn(STATUS_LABEL, status) ? (status as ReleaseStatus) : "all";
}

export function filterPath(filter: ReleaseFilter): string {
  if (filter === "all") return "/releases";
  if (filter === "recent") return `/releases?status=completed&since=${RECENT}`;
  return `/releases?status=${filter}`;
}

export function matchesFilter(
  release: ReleaseSummary,
  filter: ReleaseFilter,
  now: Date,
): boolean {
  if (filter === "all") return true;
  if (filter === "open") return isOpenRelease(release);
  if (filter !== "recent") return release.status === filter;
  return (
    release.status === "completed" &&
    release.completed_at !== null &&
    now.getTime() - Date.parse(release.completed_at) <= RECENT_MS
  );
}
