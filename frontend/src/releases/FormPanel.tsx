import { useId, type ReactNode, type Ref } from "react";

interface Props {
  title: string;
  hint?: string;
  /** Receives the title, so focus has somewhere real to land when a control in it goes away. */
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/**
 * One white sheet of a form split into parts (the create release form's Details, Destinations
 * and Components). A named group, so its title and hint are announced on the way in, and a
 * heading, so the parts can be skipped between.
 */
export function FormPanel({ title, hint, titleRef, children }: Props) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className="panel form-panel"
    >
      <div className="form-panel-head">
        <h2
          id={`${id}-title`}
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
          className="form-panel-title"
        >
          {title}
        </h2>
        {hint && (
          <p id={`${id}-hint`} className="field-hint">
            {hint}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}
