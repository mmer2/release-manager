import { Link } from "react-router-dom";
import { formatPlannedDate } from "../app/format";
import { StatusPill } from "../app/StatusPill";
import {
  RELEASE_STATUS_TONE,
  releasePath,
  STATUS_LABEL,
  type ReleaseSummary,
} from "../releases/api";
import { missingItems } from "../releases/ReleaseReadiness";
import { nextDate, ownReleases } from "./calendar";
import { HomeSection } from "./HomeSection";

/** What a release needs from its owner, or failing that, when it next goes out. */
function Detail({ release, today }: { release: ReleaseSummary; today: string }) {
  const missing =
    release.status === "planning"
      ? missingItems({
          components: release.component_count,
          destinations: release.destinations.length,
          unmerged: release.unmerged_pr_count,
        })
      : [];
  if (missing.length > 0) return missing.join(" ");
  const next = nextDate(release);
  if (next)
    return (
      <>
        Next destination {formatPlannedDate(next)}
        {next < today && (
          <>
            {". "}
            <span className="home-overdue">Date has passed</span>
          </>
        )}
      </>
    );
  const { destinations } = release;
  return destinations.length > 0 && destinations.every((d) => d.status === "completed")
    ? "Every destination is done."
    : "No dates yet.";
}

/** The open releases the signed-in person owns. */
export function OwnReleases({
  releases,
  userId,
  today,
}: {
  releases: ReleaseSummary[];
  userId: string;
  today: string;
}) {
  const own = ownReleases(releases, userId);
  if (own.length === 0) return null;
  return (
    <HomeSection title="Your releases">
      <ul className="home-list">
        {own.map((release) => (
          <li key={release.version} className="home-own-row">
            <StatusPill tone={RELEASE_STATUS_TONE[release.status]}>
              {STATUS_LABEL[release.status]}
            </StatusPill>
            <div>
              <Link className="home-release" to={releasePath(release.version)}>
                {release.version}
              </Link>
              <p className="home-own-detail">
                <Detail release={release} today={today} />
              </p>
            </div>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
