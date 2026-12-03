import { useId, type ReactNode, type Ref } from "react";

export const HELD_REASON = "Save or cancel your changes first.";

interface Props {
  /** The phase name, which is also the section's heading. */
  label: string;
  /** Id for this panel's held caption, shown while `dirty`. */
  heldCaptionId: string;
  /** Unsaved edits are open somewhere on the page. */
  dirty: boolean;
  /** No steps and no add form: say so instead of an empty panel. */
  empty: boolean;
  /** The panel element, for a page that makes it a drop target. */
  panelRef?: Ref<HTMLDivElement>;
  /** The step list and any add form. */
  children: ReactNode;
  /** The panel's foot, usually its add button; omitted when the user may not add. */
  foot?: ReactNode;
}

/** One phase of a runbook: a heading over a panel of steps, with the held caption and the foot. */
export function PhaseSection({
  label,
  heldCaptionId,
  dirty,
  empty,
  panelRef,
  children,
  foot,
}: Props) {
  const headingId = useId();
  return (
    <section className="phase" aria-labelledby={headingId}>
      <h2 id={headingId} className="phase-title">
        {label}
      </h2>
      <div className="panel phase-panel" ref={panelRef}>
        {/* Shown in every panel, so the reason sits where the user is looking; each panel's held
            controls point at their own copy. */}
        {dirty && (
          <p id={heldCaptionId} className="field-hint phase-held">
            {HELD_REASON}
          </p>
        )}
        {empty && <p className="phase-empty">{`No ${label.toLowerCase()} steps yet.`}</p>}
        {children}
        {foot && <div className="phase-foot">{foot}</div>}
      </div>
    </section>
  );
}
