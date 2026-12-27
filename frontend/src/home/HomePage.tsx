import { Link } from "react-router-dom";
import { errorMessage } from "../app/format";
import { hasPermission, useSession } from "../auth/useSession";
import { useReleases } from "../releases/api";
import { CREATE_STATE } from "../releases/filter";
import { NoReleases } from "../releases/NoReleases";
import { todayIso } from "./calendar";
import { InProgressReleases } from "./InProgressReleases";
import { OwnReleases } from "./OwnReleases";
import { ReleaseCalendar } from "./ReleaseCalendar";
import { ReleaseCounts } from "./ReleaseCounts";

export function HomePage() {
  const { me } = useSession();
  const releases = useReleases();
  if (!me) return null;
  const canCreate = hasPermission(me, "manage_releases");
  const list = releases.data;
  // The time the list was last read, so a page left open moves on to the next day as it refreshes.
  const now = new Date(releases.dataUpdatedAt);
  const today = todayIso(now);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Welcome, {me.display_name}</h1>
        </div>
        {canCreate && (
          <Link className="btn btn-primary" to="/releases" state={CREATE_STATE}>
            Create release
          </Link>
        )}
      </div>

      {releases.isError && (
        <div role="alert" className="form-alert session-error home-alert">
          <p>{errorMessage(releases.error)}</p>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => void releases.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {releases.isPending && (
        <p className="status-note" role="status">
          Loading releases
        </p>
      )}

      {list?.length === 0 && (
        <div className="panel">
          <NoReleases canCreate={canCreate} />
        </div>
      )}

      {list && list.length > 0 && (
        <>
          <ReleaseCounts releases={list} now={now} />
          <InProgressReleases releases={list} />
          <ReleaseCalendar releases={list} today={today} />
          <OwnReleases releases={list} userId={me.id} today={today} />
        </>
      )}
    </>
  );
}
