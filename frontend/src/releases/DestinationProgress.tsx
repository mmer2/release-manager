import type { PillTone } from "../app/StatusPill";
import type { DestinationProgressData } from "./api";

type Progress = Pick<DestinationProgressData, "status" | "done_count" | "total_count">;

/** A destination's status in words, where it is shown beside its progress. */
export const DESTINATION_STATUS_LABEL: Record<Progress["status"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  failed_attention: "A step failed",
  completed: "Done",
};

/** The pill each destination status reads in, beside its progress. */
export const DESTINATION_STATUS_TONE: Record<Progress["status"], PillTone> = {
  not_started: "neutral",
  in_progress: "current",
  failed_attention: "danger",
  completed: "success",
};

/** The progress in words, for assistive tech: "3 of 20 done, a step failed". */
export function progressWords({ status, done_count, total_count }: Progress): string {
  if (status === "not_started") return "not started";
  const count = `${done_count} of ${total_count} done`;
  if (status === "failed_attention") return `${count}, a step failed`;
  if (status === "completed") return `${count}, all done`;
  return count;
}

/** A check: every step is done or skipped. Shared with the Merged pill on PRs. */
export function CompletedMark({
  className = "progress-mark progress-mark-completed",
}: {
  className?: string;
}) {
  return (
    <svg
      className={className}
      aria-hidden="true"
      data-mark="completed"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      <path d="M2.25 6.4 4.9 9l4.85-6" />
    </svg>
  );
}

/** A warning triangle: a step has failed and someone should look. */
function AttentionMark() {
  return (
    <svg
      className="progress-mark progress-mark-attention"
      data-mark="failed_attention"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      <path d="M6 1.5 11 10.25H1L6 1.5Z" />
      <path d="M6 5v2" />
      <path d="M6 8.75h.01" strokeWidth="1.9" />
    </svg>
  );
}

interface Props {
  /** The destination's short code, e.g. "EU"; left out where its name is already beside it. */
  code?: string;
  progress: Progress;
  /**
   * Speaks the progress in words. Off where the container's own name already says it, such as a
   * tab whose label names the destination and its progress.
   */
  words?: boolean;
}

/**
 * A destination's progress as one token, "EU 18/18 ✓": the code, done over total ("—" until a
 * step starts), and a mark only when it needs saying (a failure, or all done).
 */
export function DestinationProgress({ code, progress, words = true }: Props) {
  const { status, done_count, total_count } = progress;
  const count = status === "not_started" ? "—" : `${done_count}/${total_count}`;
  return (
    <span className="progress-token" data-status={status}>
      <span className="progress-visual" aria-hidden="true">
        {code && <span className="progress-code">{code}</span>}
        <span className="progress-count">{count}</span>
        {status === "completed" && <CompletedMark />}
        {status === "failed_attention" && <AttentionMark />}
      </span>
      {words && (
        <span className="sr-only">
          {code ? `${code}: ${progressWords(progress)}` : progressWords(progress)}
        </span>
      )}
    </span>
  );
}
