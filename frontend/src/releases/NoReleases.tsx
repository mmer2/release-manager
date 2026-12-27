/** What the Releases page and Home say before there is a first release. */
export function NoReleases({ canCreate }: { canCreate: boolean }) {
  return (
    <div className="book-empty">
      <p className="book-empty-title">No releases yet.</p>
      <p className="book-empty-hint">
        {canCreate
          ? "Create the first release to start tracking what it ships."
          : "Releases appear here once a Release Admin creates one."}
      </p>
    </div>
  );
}
