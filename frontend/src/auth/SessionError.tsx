interface Props {
  onRetry: () => void;
}

/** Shown when the session check fails for a non-401 reason: the user is not signed out. */
export function SessionError({ onRetry }: Props) {
  return (
    <div className="page">
      <div role="alert" className="form-alert session-error">
        <p>Can't reach Release Manager. Check your connection and try again.</p>
        <button type="button" className="btn btn-quiet" onClick={onRetry}>
          Retry
        </button>
      </div>
    </div>
  );
}
