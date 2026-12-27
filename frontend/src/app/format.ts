import { ApiError } from "../api/client";

/** User-facing text for a failed request; transport failures never show a stack or status code. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Could not reach the server. Try again.";
}

const clockOnly = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const clockWithZone = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});
const dayShort = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dayFull = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Short zone name of the viewer ("AEDT"), shown once in the Time column header. */
export function zoneName(at: Date = new Date()): string {
  return (
    new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value ?? ""
  );
}

/** Local time of day without the zone; rows repeat it, so the column header carries it. */
export function formatClock(iso: string): string {
  return clockOnly.format(new Date(iso));
}

/** A calendar day in the viewer's style; the year only when it is not the current one. */
function formatCalendarDay(date: Date): string {
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return (sameYear ? dayShort : dayFull).format(date);
}

/** Date for a row; the year only when it is not the current one. */
export function formatDay(iso: string): string {
  return formatCalendarDay(new Date(iso));
}

/** Standalone moment (for example a lock expiry): zone always, date only when not today. */
export function formatMoment(iso: string): string {
  const date = new Date(iso);
  const time = clockWithZone.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${formatDay(iso)}, ${time}`;
}

/**
 * A planned day ("2026-12-04"), styled like formatDay. Parsed by hand into a local date:
 * new Date("2026-12-04") is UTC midnight and shows the day before west of Greenwich.
 */
export function formatPlannedDate(iso: string): string {
  const date = plannedDate(iso);
  return date ? formatCalendarDay(date) : iso;
}

function plannedDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  // Reject what Date would roll over (month 13, 31 Feb) rather than show a different day.
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** Two planned days as a range, with years only when either isn't in the current one. */
export function formatPlannedRange(from: string, to: string): string {
  const [first, last] = [plannedDate(from), plannedDate(to)];
  if (!first || !last) return `${from} – ${to}`;
  const thisYear = new Date().getFullYear();
  const near = first.getFullYear() === thisYear && last.getFullYear() === thisYear;
  const format = near ? dayShort : dayFull;
  return `${format.format(first)} – ${format.format(last)}`;
}

const weekdayLong = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const dayWithWeekday = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** A planned day's weekday in full: "Monday". */
export function formatWeekday(iso: string): string {
  const date = plannedDate(iso);
  return date ? weekdayLong.format(date) : iso;
}

/** A planned day near today, so without its year: "5 Jan", or "Tue 5 Jan" with the weekday. */
export function formatNearDay(iso: string, withWeekday = false): string {
  const date = plannedDate(iso);
  return date ? (withWeekday ? dayWithWeekday : dayShort).format(date) : iso;
}

const clockShort = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Local time of day in hours and minutes. */
export function formatTime(iso: string): string {
  return clockShort.format(new Date(iso));
}

/** The day something happened, near ones by name: "Today", "Yesterday", "31 Dec". */
export function formatRecentDay(iso: string): string {
  const day = new Date(iso).toDateString();
  const now = new Date();
  if (day === now.toDateString()) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return day === yesterday.toDateString() ? "Yesterday" : formatDay(iso);
}

/**
 * When a runbook step changed: hours and minutes, which is the grain release night runs at, with
 * the day in front once it is not today (a release that ran past midnight, or yesterday's).
 */
export function formatStepTime(iso: string): string {
  const date = new Date(iso);
  const time = clockShort.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${formatCalendarDay(date)} ${time}`;
}

/**
 * A runbook step's status stamp: the day and the time, always. Read back the morning after or
 * across midnight, a bare time is ambiguous.
 */
export function formatStepStamp(iso: string): string {
  const date = new Date(iso);
  return `${formatCalendarDay(date)} ${clockShort.format(date)}`;
}
