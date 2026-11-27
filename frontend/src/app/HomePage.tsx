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
      <ol className="panel cue-list" aria-label="Where to go">
        {items.map((item, index) => (
          <li key={item.to} className="cue">
            <span className="cue-number" aria-hidden="true">
              {index + 1}
            </span>
            <div>
              <Link to={item.to} className="cue-title">
                {item.label}
              </Link>
              <p className="cue-detail">{item.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
