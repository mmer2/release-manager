import { useId, type ReactNode, type Ref } from "react";

/** A titled part of Home, on its own panel, with any controls beside its title. */
export function HomeSection({
  title,
  controls,
  ref,
  children,
}: {
  title: string;
  controls?: ReactNode;
  /** Given when the section takes the focus of a control that goes away. */
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className="home-section"
      aria-labelledby={id}
      ref={ref}
      tabIndex={ref ? -1 : undefined}
    >
      <div className="home-section-head">
        <h2 className="home-title" id={id}>
          {title}
        </h2>
        {controls}
      </div>
      <div className="panel">{children}</div>
    </section>
  );
}
