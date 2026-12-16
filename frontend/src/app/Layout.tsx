import { NavLink, Outlet } from "react-router-dom";
import { ROLE_LABELS, hasPermission, useLogout, useSession } from "../auth/useSession";
import { NavMenu } from "./NavMenu";
import { NAV_ITEMS } from "./nav";

// Every signed-in user's own pages, under their name.
const ACCOUNT_ITEMS = [{ to: "/account/password", label: "Change password" }] as const;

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
          <NavMenu label="Admin" items={items.filter((i) => i.group === "admin")} />
        </nav>
        <div className="whoami">
          <NavMenu
            className="whoami-menu"
            label={
              <span className="whoami-name">
                {me.display_name}
                <span className="whoami-role">
                  <span className="whoami-sep"> · </span>
                  {ROLE_LABELS[me.role]}
                </span>
              </span>
            }
            items={ACCOUNT_ITEMS}
          />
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
