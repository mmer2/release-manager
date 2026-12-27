import { useId, type ReactNode } from "react";

/** A titled part of Home, on its own panel, with any controls beside its title. */
export function HomeSection({
  title,
  controls,
  children,
}: {
  title: string;
  controls?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="home-section" aria-labelledby={id}>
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
