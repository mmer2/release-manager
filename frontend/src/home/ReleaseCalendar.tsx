import { useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { formatNearDay, formatPlannedRange, formatWeekday } from "../app/format";
import { StatusPill } from "../app/StatusPill";
import {
  RELEASE_STATUS_TONE,
  releasePath,
  STATUS_LABEL,
  type ReleaseSummary,
} from "../releases/api";
import {
  DESTINATION_STATUS_LABEL,
  DESTINATION_STATUS_TONE,
} from "../releases/DestinationProgress";
import {
  buildCalendar,
  WEEK_PARAM,
  weekFrom,
  type CalendarDay,
  type CalendarEntry,
} from "./calendar";
import { HomeSection } from "./HomeSection";
import { useNarrowScreen } from "./useNarrowScreen";

const TITLE = "Release calendar";

const entryKey = ({ release, destination }: CalendarEntry) =>
  `${release.version} ${destination.code}`;

function EntryName({ release, destination }: CalendarEntry) {
  return (
    <>
      <Link className="home-release" to={releasePath(release.version)}>
        {release.version}
      </Link>
      <span className="home-code">{destination.code}</span>
    </>
  );
}

/**
 * Until a release starts there is only its own status to show; then each destination has one.
 * Once cancelled, that is what matters about all of them.
 */
function EntryStatus({ release, destination }: CalendarEntry) {
  return release.status === "in_progress" || release.status === "completed" ? (
    <StatusPill tone={DESTINATION_STATUS_TONE[destination.status]}>
      {DESTINATION_STATUS_LABEL[destination.status]}
    </StatusPill>
  ) : (
    <StatusPill tone={RELEASE_STATUS_TONE[release.status]}>
      {STATUS_LABEL[release.status]}
    </StatusPill>
  );
}

function Day({ day, withWeekday = false }: { day: CalendarDay; withWeekday?: boolean }) {
  return (
    <>
      <time
        className="calendar-date"
        dateTime={day.date}
        aria-current={day.isToday ? "date" : undefined}
      >
        {day.isToday && "Today, "}
        {formatNearDay(day.date, withWeekday)}
      </time>
      {day.entries.length > 0 && (
        <ul className="home-list">
          {day.entries.map((entry) => (
            <li
              key={entryKey(entry)}
              className={
                entry.release.status === "cancelled"
                  ? "calendar-entry calendar-entry-inactive"
                  : "calendar-entry"
              }
            >
              <span className="calendar-entry-name">
                <EntryName {...entry} />
              </span>
              <EntryStatus {...entry} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CalendarTable({ weeks }: { weeks: CalendarDay[][] }) {
  return (
    <table className="calendar">
      <caption className="sr-only">{TITLE}</caption>
      <thead>
        <tr>
          {weeks[0].map((day) => (
            <th key={day.date} scope="col">
              {formatWeekday(day.date)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0].date}>
            {week.map((day) => (
              <td key={day.date}>
                <Day day={day} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The calendar where columns don't fit: only the days that have something. */
function Agenda({ weeks }: { weeks: CalendarDay[][] }) {
  return (
    <ul className="home-list" aria-label={TITLE}>
      {weeks
        .flat()
        .filter((day) => day.entries.length > 0)
        .map((day) => (
          <li key={day.date} className="agenda-day">
            <Day day={day} withWeekday />
          </li>
        ))}
    </ul>
  );
}

function Arrow({ d }: { d: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

export function ReleaseCalendar({
  releases,
  today,
}: {
  releases: ReleaseSummary[];
  today: string;
}) {
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const previous = useRef<HTMLButtonElement>(null);
  const moved = weekFrom(params);
  const { weeks, start, end, empty } = buildCalendar(releases, today, moved);

  /** Replaces the address, so Back leaves Home rather than stepping through every week seen. */
  function show(week: number) {
    navigate({ search: week === 0 ? "" : `?${WEEK_PARAM}=${week}` }, { replace: true });
  }

  function showToday() {
    show(0);
    // This button goes once today is in view; its neighbour takes the focus.
    previous.current?.focus();
  }

  return (
    <HomeSection
      title={TITLE}
      controls={
        <div className="calendar-nav">
          {moved !== 0 && (
            <button type="button" className="btn btn-quiet" onClick={showToday}>
              Today
            </button>
          )}
          <button
            type="button"
            ref={previous}
            className="btn btn-quiet calendar-arrow"
            aria-label="Previous week"
            onClick={() => show(moved - 1)}
          >
            <Arrow d="M10 3 5 8l5 5" />
          </button>
          <span className="calendar-range" aria-live="polite">
            {formatPlannedRange(start, end)}
          </span>
          <button
            type="button"
            className="btn btn-quiet calendar-arrow"
            aria-label="Next week"
            onClick={() => show(moved + 1)}
          >
            <Arrow d="m6 3 5 5-5 5" />
          </button>
        </div>
      }
    >
      {!narrow ? (
        <CalendarTable weeks={weeks} />
      ) : empty ? (
        <p className="calendar-none">Nothing is planned in these weeks.</p>
      ) : (
        <Agenda weeks={weeks} />
      )}
    </HomeSection>
  );
}
