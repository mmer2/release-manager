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

/** Date for a row; the year only when it is not the current one. */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return (sameYear ? dayShort : dayFull).format(date);
}

/** Standalone moment (for example a lock expiry): zone always, date only when not today. */
export function formatMoment(iso: string): string {
  const date = new Date(iso);
  const time = clockWithZone.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${formatDay(iso)}, ${time}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "2026-12-04" as "4 Dec 2026". Parsed by hand: new Date("2026-12-04") is UTC midnight and can shift a day. */
export function formatPlannedDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : iso;
}
