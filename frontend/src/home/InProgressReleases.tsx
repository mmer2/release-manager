import { Link } from "react-router-dom";
import { StatusPill } from "../app/StatusPill";
import {
  RELEASE_STATUS_TONE,
  releasePath,
  STATUS_LABEL,
  type ReleaseSummary,
} from "../releases/api";
import { TAB_PARAM } from "../releases/releaseAddress";
import { HomeSection } from "./HomeSection";

/** Releases running now, each leading to its runbook. */
export function InProgressReleases({ releases }: { releases: ReleaseSummary[] }) {
  const running = releases.filter((r) => r.status === "in_progress");
  if (running.length === 0) return null;
  return (
    <HomeSection title="In progress">
      <ul className="home-list">
        {running.map(({ version, status }) => (
          <li key={version} className="home-running">
            <Link
              className="home-release"
              to={`${releasePath(version)}?${TAB_PARAM}=runbook`}
            >
              Release {version}
            </Link>
            <StatusPill tone={RELEASE_STATUS_TONE[status]}>
              {STATUS_LABEL[status]}
            </StatusPill>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
