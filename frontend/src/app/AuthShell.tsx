import type { ReactNode } from "react";

interface Props {
  title: string;
  lede: string;
  children: ReactNode;
}

/** Frame for the pages shown before a session is usable: sign-in and forced password change. */
export function AuthShell({ title, lede, children }: Props) {
  return (
    <div className="shell">
      <header className="topbar">
        <span className="wordmark">Release Manager</span>
      </header>
      <main className="auth-main">
        <section className="panel auth-panel">
          <h1 className="page-title">{title}</h1>
          <p className="page-lede">{lede}</p>
          {children}
        </section>
      </main>
    </div>
  );
}
