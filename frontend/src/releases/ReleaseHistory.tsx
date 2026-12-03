import { useState } from "react";
import { errorMessage, zoneName } from "../app/format";
import { EventTable, namesFrom, SkeletonRows } from "../admin/audit/EventTable";
import { useReleaseHistory } from "./api";

interface Props {
  version: string;
  /** History loads the first time its tab is shown, not with the overview. */
  enabled: boolean;
}

/** This release's audit events, newest first, as the audit log's sentence-led entries. */
export function ReleaseHistory({ version, enabled }: Props) {
  const history = useReleaseHistory(version, enabled);
  const [announcement, setAnnouncement] = useState("");
  const rows = (history.data?.pages ?? []).flatMap((p) => p.items);
  const zone = zoneName();

  async function loadMore() {
    const result = await history.fetchNextPage();
    const last = result.data?.pages.at(-1)?.items.length;
    if (last) setAnnouncement(`Loaded ${last} more ${last === 1 ? "event" : "events"}.`);
  }

  return (
    <>
      <p className="history-lede">
        Every change to this release, newest first. Times are shown in {zone}.
      </p>
      <section
        className="panel book"
        aria-label="Release history"
        aria-busy={history.isPending}
      >
        {history.isError && !history.data ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(history.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void history.refetch()}
            >
              Retry
            </button>
          </div>
        ) : history.isPending ? (
          <>
            <p className="sr-only" role="status">
              Loading history
            </p>
            <SkeletonRows />
          </>
        ) : rows.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No history yet.</p>
          </div>
        ) : (
          <EventTable
            caption={`Release ${version} history, newest first`}
            zone={zone}
            rows={rows}
            names={namesFrom(rows)}
            showEntity={false}
            showCode={false}
          />
        )}
        {history.isFetchNextPageError && (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(history.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void history.fetchNextPage()}
            >
              Retry
            </button>
          </div>
        )}
        {history.hasNextPage && (
          <div className="book-more">
            <button
              type="button"
              className="btn btn-quiet"
              aria-disabled={history.isFetchingNextPage}
              onClick={() => {
                if (!history.isFetchingNextPage) void loadMore();
              }}
            >
              {history.isFetchingNextPage ? "Loading" : "Load more"}
            </button>
          </div>
        )}
      </section>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </>
  );
}
