import { NavLink, Outlet } from "react-router-dom";
import { ROLE_LABELS, hasPermission, useLogout, useSession } from "../auth/useSession";
import { AdminMenu } from "./AdminMenu";
import { NAV_ITEMS } from "./nav";

export function Layout() {
  const { me } = useSession();
  const logout = useLogout();

  if (!me) return null;
  const items = NAV_ITEMS.filter((i) => !i.permission || hasPermission(me, i.permission));

  return (
    <div className="shell">
      <header className="topbar">
        <NavLink to="/" className="wordmark">
          Release Manager
        </NavLink>
        <nav aria-label="Main" className="topnav">
          <NavLink to="/" end>
            Home
          </NavLink>
          {items
            .filter((i) => !i.group)
            .map((i) => (
              <NavLink key={i.to} to={i.to}>
                {i.label}
              </NavLink>
            ))}
          <AdminMenu items={items.filter((i) => i.group === "admin")} />
        </nav>
        <div className="whoami">
          <span>
            {me.display_name}
            <span className="whoami-role">
              <span className="whoami-sep"> · </span>
              {ROLE_LABELS[me.role]}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-onbar"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </div>
  );
}
