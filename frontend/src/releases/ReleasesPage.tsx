import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Field } from "../app/Field";
import { errorMessage, formatDay, formatPlannedDate } from "../app/format";
import { hasPermission, useSession } from "../auth/useSession";
import { releasePath, STATUS_LABEL, useReleases, type ReleaseSummary } from "./api";
import { CreateReleaseForm } from "./CreateReleaseForm";
import { DestinationProgress } from "./DestinationProgress";

/** Case-insensitive substring match on the version, the only thing people search releases by. */
function matchesSearch(release: ReleaseSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || release.version.toLowerCase().includes(q);
}

function componentCount(count: number): string {
  if (count === 0) return "No components";
  return count === 1 ? "1 component" : `${count} components`;
}

/** Where the release goes and how far each destination has got: "EU 18/18 ✓ Dec 4". */
function DestinationsCell({
  destinations,
}: {
  destinations: ReleaseSummary["destinations"];
}) {
  if (destinations.length === 0) return <td className="cell-unset">No destinations</td>;
  return (
    <td>
      <ul className="progress-list" aria-label="Destinations">
        {destinations.map((d) => (
          <li key={d.code}>
            <DestinationProgress code={d.code} progress={d} />
            {d.planned_on && (
              <span className="progress-date">
                <span className="sr-only">, planned for </span>
                {formatPlannedDate(d.planned_on)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </td>
  );
}

function ReleaseRow({ release }: { release: ReleaseSummary }) {
  const cancelled = release.status === "cancelled";
  return (
    <tr className={cancelled ? "row-inactive" : undefined}>
      <th scope="row" className="cell-name cell-version">
        <Link to={releasePath(release.version)}>{release.version}</Link>
      </th>
      <td>
        <span className={cancelled ? "status status-off" : "status"}>
          {STATUS_LABEL[release.status]}
        </span>
      </td>
      <td>{release.owner.display_name}</td>
      <td className={release.git_branch ? "cell-branch" : "cell-branch cell-unset"}>
        {release.git_branch || "No branch"}
      </td>
      <DestinationsCell destinations={release.destinations} />
      <td className={release.component_count === 0 ? "cell-unset" : undefined}>
        {componentCount(release.component_count)}
      </td>
      <td className="cell-date">
        <time dateTime={release.created_at}>{formatDay(release.created_at)}</time>
      </td>
    </tr>
  );
}

export function ReleasesPage() {
  const { me } = useSession();
  const navigate = useNavigate();
  const releases = useReleases();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const createButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const canCreate = me ? hasPermission(me, "manage_releases") : false;
  // The server returns releases newest first.
  const list = releases.data ?? [];
  const searching = query.trim() !== "";
  // Client-side: the whole list is already loaded and a team ships tens of releases a year.
  const shown = list.filter((r) => matchesSearch(r, query));

  function clearSearch() {
    setQuery("");
    searchInput.current?.focus();
  }

  function closeCreate() {
    setCreating(false);
    queueMicrotask(() => createButton.current?.focus());
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Releases</h1>
          <p className="page-lede">Every release, newest first.</p>
        </div>
        {canCreate && (
          <button
            type="button"
            ref={createButton}
            className="btn btn-primary"
            aria-expanded={creating}
            onClick={() => setCreating((v) => !v)}
          >
            Create release
          </button>
        )}
      </div>

      {canCreate && creating && (
        <section className="create-release" aria-label="New release">
          <CreateReleaseForm
            onCancel={closeCreate}
            onCreated={(release) => navigate(releasePath(release.version))}
          />
        </section>
      )}

      {list.length > 0 && (
        <form
          role="search"
          className="filters users-search"
          aria-label="Releases"
          onSubmit={(e) => e.preventDefault()}
        >
          <Field
            ref={searchInput}
            label="Search releases"
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
          />
          <p className="search-count" aria-live="polite">
            {searching
              ? `Showing ${shown.length} of ${list.length} ${list.length === 1 ? "release" : "releases"}`
              : ""}
          </p>
        </form>
      )}

      <section className="panel table-panel" aria-busy={releases.isPending}>
        {releases.isError ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(releases.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void releases.refetch()}
            >
              Retry
            </button>
          </div>
        ) : releases.isPending ? (
          <p className="status-note" role="status">
            Loading releases
          </p>
        ) : list.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No releases yet.</p>
            <p className="book-empty-hint">
              {canCreate
                ? "Create the first release to start tracking what it ships."
                : "Releases appear here once a Release Admin creates one."}
            </p>
          </div>
        ) : searching && shown.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No releases match “{query.trim()}”</p>
            <p className="book-empty-hint">
              Search looks at release versions, including cancelled releases.
            </p>
            <button
              type="button"
              className="btn btn-quiet empty-action"
              onClick={clearSearch}
            >
              Clear search
            </button>
          </div>
        ) : (
          <table className="data-table releases-table">
            <caption className="sr-only">Releases</caption>
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col">Owner</th>
                <th scope="col">Branch</th>
                <th scope="col">Destinations</th>
                <th scope="col">Components</th>
                <th scope="col" className="col-date">
                  Created
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((release) => (
                <ReleaseRow key={release.version} release={release} />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
