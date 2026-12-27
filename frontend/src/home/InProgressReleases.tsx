import { Link } from "react-router-dom";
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
import { TAB_PARAM } from "../releases/releaseAddress";
import { HomeSection } from "./HomeSection";

/** Releases running now, each destination on show so a failed step is never rolled up. */
export function InProgressReleases({ releases }: { releases: ReleaseSummary[] }) {
  const running = releases.filter((r) => r.status === "in_progress");
  if (running.length === 0) return null;
  return (
    <HomeSection title="In progress">
      {running.map(({ version, status, destinations }) => (
        <div key={version} className="home-running">
          <div className="home-running-name">
            <Link
              className="home-release"
              to={`${releasePath(version)}?${TAB_PARAM}=runbook`}
            >
              Release {version}
            </Link>
            <StatusPill tone={RELEASE_STATUS_TONE[status]}>
              {STATUS_LABEL[status]}
            </StatusPill>
          </div>
          <ul
            className="home-list home-progress"
            aria-label={`Destinations of release ${version}`}
          >
            {destinations.map((d) => (
              <li key={d.code}>
                <span className="home-code">{d.code}</span>
                <span className="home-progress-count">
                  <span aria-hidden="true">
                    {d.done_count}/{d.total_count}
                  </span>
                  <span className="sr-only">
                    {d.done_count} of {d.total_count} steps done
                  </span>
                </span>
                <StatusPill tone={DESTINATION_STATUS_TONE[d.status]}>
                  {DESTINATION_STATUS_LABEL[d.status]}
                </StatusPill>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </HomeSection>
  );
}
