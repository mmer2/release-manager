import { useId, useRef } from "react";
import { Link } from "react-router-dom";
import { errorMessage, formatRecentDay, formatTime } from "../app/format";
import { releasePath, useReleaseActivity, type ReleaseActivity } from "../releases/api";
import { HomeSection } from "./HomeSection";

const WHAT: Record<ReleaseActivity["action"], string> = {
  "release.created": "Created",
  "release.marked_ready": "Marked ready",
  "release.returned_to_planning": "Moved back to planning",
  "release.started": "Started",
  "release.completed": "Completed",
  "release.reopened": "Reopened",
  "release.cancelled": "Cancelled",
};

/** The list is newest first, so each day's events are already together. */
function byDay(events: ReleaseActivity[]): [string, ReleaseActivity[]][] {
  const days = new Map<string, ReleaseActivity[]>();
  for (const event of events) {
    const day = formatRecentDay(event.occurred_at);
    days.set(day, [...(days.get(day) ?? []), event]);
  }
  return [...days];
}

function Day({ name, events }: { name: string; events: ReleaseActivity[] }) {
  const id = useId();
  return (
    <div className="activity-day">
      <h3 className="activity-day-name" id={id}>
        {name}
      </h3>
      <ul className="home-list" aria-labelledby={id}>
        {events.map((event) => (
          <li key={event.id} className="activity-row">
            <time dateTime={event.occurred_at}>{formatTime(event.occurred_at)}</time>
            <span>
              <Link className="home-release" to={releasePath(event.version)}>
                {event.version}
              </Link>{" "}
              {WHAT[event.action]}
              {event.actor && ` by ${event.actor.display_name}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The latest turning points across every release. */
export function RecentActivity() {
  const activity = useReleaseActivity();
  const section = useRef<HTMLElement>(null);
  const events = activity.data ?? [];
  // A first load is silent; trying again after a failure keeps the section where it was.
  const retrying = activity.isPending && activity.errorUpdateCount > 0;
  if (!activity.isError && !retrying && events.length === 0) return null;

  function retry() {
    // The button goes with the message, so the section takes its focus.
    section.current?.focus();
    void activity.refetch();
  }

  return (
    <HomeSection title="Recent activity" ref={section}>
      {activity.isError && (
        <div role="alert" className="form-alert session-error book-alert">
          <p>{errorMessage(activity.error)}</p>
          <button type="button" className="btn btn-quiet" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      {retrying && (
        <p className="activity-day" role="status">
          Loading recent activity
        </p>
      )}
      {byDay(events).map(([name, entries]) => (
        <Day key={name} name={name} events={entries} />
      ))}
    </HomeSection>
  );
}
