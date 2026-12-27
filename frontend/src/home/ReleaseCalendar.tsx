import { Link } from "react-router-dom";
import { formatNearDay, formatPlannedDate, formatWeekday } from "../app/format";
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
import { buildCalendar, type CalendarDay, type CalendarEntry } from "./calendar";
import { HomeSection } from "./HomeSection";
import { useNarrowScreen } from "./useNarrowScreen";

const TITLE = "Next three weeks";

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

/** Until a release starts there is only its own status to show; then each destination has one. */
function EntryStatus({ release, destination }: CalendarEntry) {
  return release.status === "in_progress" ? (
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
            <li key={entryKey(entry)} className="calendar-entry">
              <span className="calendar-entry-name">
                <EntryName {...entry} />
              </span>
              <EntryStatus {...entry} />
              {entry.overdue && <span className="home-overdue">Date has passed</span>}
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

/** Destinations the calendar has no day for. */
function OffCalendar({ label, entries }: { label: string; entries: CalendarEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <div className="calendar-more">
      <p className="calendar-more-label">{label}</p>
      <ul className="home-list" aria-label={label}>
        {entries.map((entry) => (
          <li key={entryKey(entry)}>
            <EntryName {...entry} />
            {entry.destination.planned_on && (
              <span className="calendar-more-date">
                {formatPlannedDate(entry.destination.planned_on)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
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
  const { weeks, earlier, undated, empty } = buildCalendar(releases, today);
  return (
    <HomeSection title={TITLE}>
      {empty ? (
        <p className="calendar-none">Nothing is planned in the next three weeks.</p>
      ) : narrow ? (
        <Agenda weeks={weeks} />
      ) : (
        <CalendarTable weeks={weeks} />
      )}
      <OffCalendar label="Earlier dates that have passed" entries={earlier} />
      <OffCalendar label="No date yet" entries={undated} />
    </HomeSection>
  );
}
