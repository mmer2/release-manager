import { Link } from "react-router-dom";
import { ROLE_LABELS, hasPermission, useSession } from "../auth/useSession";
import { NAV_ITEMS } from "./nav";

export function HomePage() {
  const { me } = useSession();
  if (!me) return null;
  const items = NAV_ITEMS.filter((i) => !i.permission || hasPermission(me, i.permission));

  return (
    <>
      <h1 className="page-title">Welcome, {me.display_name}</h1>
      <p className="page-lede">Signed in as {ROLE_LABELS[me.role]}.</p>
      <ul className="panel index-list" aria-label="Where to go">
        {items.map((item) => (
          <li key={item.to} className="index-item">
            <Link to={item.to} className="index-title">
              {item.label}
            </Link>
            <p className="index-detail">{item.description}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
