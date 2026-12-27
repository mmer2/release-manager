import type { ReleaseSummary } from "../releases/api";
import { isOpenRelease } from "../releases/filter";

// Planned dates are plain days ("2027-01-05"). That form sorts in date order, so days are
// compared as text and never pass through a timezone.

const WEEKS = 3;

export interface CalendarEntry {
  release: ReleaseSummary;
  destination: ReleaseSummary["destinations"][number];
  /** Its day is before today and it isn't done. */
  overdue: boolean;
}

export interface CalendarDay {
  date: string;
  isToday: boolean;
  entries: CalendarEntry[];
}

export interface ReleaseCalendarData {
  /** Three weeks in a row. Every week has the same days. */
  weeks: CalendarDay[][];
  /** The first Monday and the last Sunday, shown or not. */
  start: string;
  end: string;
  /** No day shown has an entry. */
  empty: boolean;
}

/** Holds how many weeks the calendar has been moved, so Back from a release returns to them. */
export const WEEK_PARAM = "week";

/** Weeks moved from this one; this week for anything the arrows wouldn't have written. */
export function weekFrom(params: URLSearchParams): number {
  const value = params.get(WEEK_PARAM) ?? "";
  return /^-?\d{1,3}$/.test(value) ? Number(value) : 0;
}

function isoDay(date: Date): string {
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  return [
    pad(date.getFullYear(), 4),
    pad(date.getMonth() + 1, 2),
    pad(date.getDate(), 2),
  ].join("-");
}

/** Today where the reader is. */
export function todayIso(now: Date): string {
  return isoDay(now);
}

const byVersionThenCode = (a: CalendarEntry, b: CalendarEntry) =>
  a.release.version.localeCompare(b.release.version, undefined, { numeric: true }) ||
  a.destination.code.localeCompare(b.destination.code);

/** The three weeks starting `moved` weeks from this one. */
export function buildCalendar(
  releases: ReleaseSummary[],
  today: string,
  moved = 0,
): ReleaseCalendarData {
  const [year, month, day] = today.split("-").map(Number);
  // Monday is 0, so a Sunday belongs to the week that began six days before it.
  const weekday = (new Date(year, month - 1, day).getDay() + 6) % 7;
  // Counted in calendar days, not hours: a day is 23 or 25 hours long when the clocks change.
  const dayAt = (offset: number) =>
    isoDay(new Date(year, month - 1, day - weekday + moved * 7 + offset));
  const start = dayAt(0);
  const end = dayAt(WEEKS * 7 - 1);

  const byDate = new Map<string, CalendarEntry[]>();
  for (const release of releases) {
    if (release.status === "cancelled") continue;
    for (const destination of release.destinations) {
      const planned = destination.planned_on;
      if (planned === null || planned < start || planned > end) continue;
      const overdue = planned < today && destination.status !== "completed";
      byDate.set(planned, [
        ...(byDate.get(planned) ?? []),
        { release, destination, overdue },
      ]);
    }
  }

  const offsets = Array.from({ length: WEEKS }, (_, week) => week * 7);
  const used = (weekdayIndex: number) =>
    offsets.some((week) => byDate.has(dayAt(week + weekdayIndex)));
  const length = used(6) ? 7 : used(5) ? 6 : 5;

  return {
    weeks: offsets.map((week) =>
      Array.from({ length }, (_, i) => {
        const date = dayAt(week + i);
        return {
          date,
          isToday: date === today,
          entries: (byDate.get(date) ?? []).sort(byVersionThenCode),
        };
      }),
    ),
    start,
    end,
    empty: byDate.size === 0,
  };
}

/** The soonest planned day of a destination that isn't done. */
export function nextDate(release: ReleaseSummary): string | null {
  const days = release.destinations
    .filter((d) => d.status !== "completed")
    .flatMap((d) => d.planned_on ?? []);
  return days.sort()[0] ?? null;
}

/** The person's open releases, soonest first, then those without a date. */
export function ownReleases(
  releases: ReleaseSummary[],
  userId: string,
): ReleaseSummary[] {
  const LAST = "~";
  return releases
    .filter((r) => r.owner.id === userId && isOpenRelease(r))
    .sort((a, b) => {
      const [x, y] = [nextDate(a) ?? LAST, nextDate(b) ?? LAST];
      return x < y ? -1 : x > y ? 1 : 0;
    });
}
