import { Link } from "react-router-dom";
import type { ReleaseSummary } from "../releases/api";
import { filterPath, matchesFilter, type ReleaseFilter } from "../releases/filter";

const COUNTS: [ReleaseFilter, string][] = [
  ["open", "open"],
  ["planning", "in planning"],
  ["ready", "ready"],
  ["in_progress", "in progress"],
  ["recent", "completed in the last 90 days"],
];

/** How many releases there are of each kind; each count opens the releases it counted. */
export function ReleaseCounts({
  releases,
  now,
}: {
  releases: ReleaseSummary[];
  now: Date;
}) {
  return (
    <ul className="panel home-list home-counts" aria-label="Releases by status">
      {COUNTS.map(([filter, words]) => (
        <li key={filter}>
          <Link to={filterPath(filter)}>
            <b>{releases.filter((r) => matchesFilter(r, filter, now)).length}</b>{" "}
            <span>{words}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
