import type { ReactNode } from "react";

/**
 * The status pill family. Yellow ("current") is the Stage-Light Rule's: only what is running now.
 * "neutral" is outlined, for states nothing has happened to yet or the ordinary everyday state.
 * "ready" is that outline firmed up to ink: a release prepared but not yet running.
 */
export type PillTone =
  | "current"
  | "success"
  | "danger"
  | "warning"
  | "neutral"
  | "ready"
  | "quiet";

/** A status word in a pill. The word is the content, so assistive tech hears it as written. */
export function StatusPill({
  tone,
  children,
  className,
  title,
}: {
  tone: PillTone;
  children: ReactNode;
  className?: string;
  /** Only for what the word alone can't explain; the word still carries the status. */
  title?: string;
}) {
  return (
    <span
      className={className ? `status-pill ${className}` : "status-pill"}
      data-tone={tone}
      title={title}
    >
      {children}
    </span>
  );
}
