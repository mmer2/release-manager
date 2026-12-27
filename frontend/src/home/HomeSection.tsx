import { useId, type ReactNode } from "react";

/** A titled part of Home, on its own panel. */
export function HomeSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="home-section" aria-labelledby={id}>
      <h2 className="home-title" id={id}>
        {title}
      </h2>
      <div className="panel">{children}</div>
    </section>
  );
}
