import { ApiError } from "../api/client";

/** User-facing text for a failed request; transport failures never show a stack or status code. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Could not reach the server. Try again.";
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});
const day = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Local time of day with the short zone name, so a reader in another zone is never misled. */
export function formatClock(iso: string): string {
  return clock.format(new Date(iso));
}

export function formatDay(iso: string): string {
  return day.format(new Date(iso));
}
