import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Field, SelectField } from "../app/Field";
import { errorMessage, formatDay } from "../app/format";
import { StatusPill } from "../app/StatusPill";
import { hasPermission, useSession } from "../auth/useSession";
import {
  RELEASE_STATUS_TONE,
  releasePath,
  STATUS_LABEL,
  useReleases,
  type ReleaseSummary,
} from "./api";
import { CreateReleaseForm } from "./CreateReleaseForm";
import {
  CREATE_STATE,
  FILTER_LABEL,
  filterFrom,
  filterPath,
  matchesFilter,
  type ReleaseFilter,
} from "./filter";

/** The choices in reading order. "recent" joins them only while a link has chosen it. */
const FILTERS: ReleaseFilter[] = [
  "all",
  "open",
  "planning",
  "ready",
  "in_progress",
  "completed",
  "cancelled",
];

/** Case-insensitive substring match on the version, the only thing people search releases by. */
function matchesSearch(release: ReleaseSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || release.version.toLowerCase().includes(q);
}

/** Where the release goes, as codes: "EU  US  AU". Progress and dates are on the release page. */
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
            <span className="progress-code">{d.code}</span>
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
        <StatusPill tone={RELEASE_STATUS_TONE[release.status]}>
          {STATUS_LABEL[release.status]}
        </StatusPill>
      </td>
      <td>{release.owner.display_name}</td>
      <DestinationsCell destinations={release.destinations} />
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
  // The visit the form was opened in. Releases in the nav starts a new visit to this same page,
  // which brings the list back.
  const { key: visit, state } = useLocation();
  // Home's Create release link lands here with the form already open.
  const sentToCreate =
    (state as Partial<typeof CREATE_STATE> | null)?.create === CREATE_STATE.create;
  const [creatingIn, setCreatingIn] = useState<string | null>(
    sentToCreate ? visit : null,
  );
  const [params] = useSearchParams();
  const filter = filterFrom(params);
  const [query, setQuery] = useState("");
  const createButton = useRef<HTMLButtonElement>(null);
  const refocusCreate = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);

  const canCreate = me ? hasPermission(me, "manage_releases") : false;
  const creating = canCreate && creatingIn === visit;
  // The server returns releases newest first.
  const list = releases.data ?? [];
  const searching = query.trim() !== "";
  // Client-side: the whole list is already loaded and a team ships tens of releases a year.
  const now = new Date();
  const shown = list.filter(
    (r) => matchesSearch(r, query) && matchesFilter(r, filter, now),
  );

  function chooseFilter(next: ReleaseFilter) {
    navigate(filterPath(next), { replace: true });
  }

  function clearSearch() {
    setQuery("");
    searchInput.current?.focus();
  }

  function clearFilters() {
    chooseFilter("all");
    clearSearch();
  }

  // The opener is only rendered while the form is closed, so focus can only go back to it once
  // the close has committed.
  useEffect(() => {
    if (creating || !refocusCreate.current) return;
    refocusCreate.current = false;
    createButton.current?.focus();
  }, [creating]);

  function closeCreate() {
    refocusCreate.current = true;
    setCreatingIn(null);
    // Forget why we came, so a reload shows the list and not the form again.
    if (sentToCreate) navigate(filterPath(filter), { replace: true });
  }

  // The form takes the page's place: the list has nothing to do with filling it in.
  if (creating) {
    return (
      <>
        <div className="page-head">
          <h1 className="page-title">New release</h1>
        </div>
        <section className="create-release" aria-label="New release">
          <CreateReleaseForm
            onCancel={closeCreate}
            // Sent here only for the form: Back from the new release then skips it.
            onCreated={(release) =>
              navigate(releasePath(release.version), { replace: sentToCreate })
            }
          />
        </section>
      </>
    );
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
            onClick={() => setCreatingIn(visit)}
          >
            Create release
          </button>
        )}
      </div>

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
          <SelectField
            label="Status"
            value={filter}
            onChange={(e) => chooseFilter(e.target.value as ReleaseFilter)}
          >
            {(filter === "recent" ? [...FILTERS, filter] : FILTERS).map((f) => (
              <option key={f} value={f}>
                {FILTER_LABEL[f]}
              </option>
            ))}
          </SelectField>
          <p className="search-count" aria-live="polite">
            {searching || filter !== "all"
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
        ) : filter !== "all" && shown.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No releases match these filters</p>
            <button
              type="button"
              className="btn btn-quiet empty-action"
              onClick={clearFilters}
            >
              Clear filters
            </button>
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
                <th scope="col">Destinations</th>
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
