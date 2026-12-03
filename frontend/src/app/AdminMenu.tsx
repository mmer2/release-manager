import { useEffect, useId, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { NavItem } from "./nav";

function isWithin(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

/**
 * Disclosure navigation (a button that shows a list of links), not an ARIA menu: the entries
 * are ordinary links, so Tab moves through them and no arrow-key model is imposed.
 */
export function AdminMenu({ items }: { items: readonly NavItem[] }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  // Any route change closes it, including Back/Forward while it is open.
  if (open && openedAt !== pathname) {
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;
  const current = items.some((i) => isWithin(pathname, i.to));

  return (
    <div
      ref={rootRef}
      className="topnav-menu"
      onBlur={(event) => {
        // Tabbing past the last link leaves the menu; it should not stay open over the page.
        const next = event.relatedTarget as Node | null;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={current ? "topnav-trigger is-current" : "topnav-trigger"}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpenedAt(pathname);
          setOpen((was) => !was);
        }}
      >
        Admin {/* is-current is only visual; this tells assistive tech the same thing. */}
        {current && <span className="sr-only">(current section)</span>}
        <svg
          className="topnav-chevron"
          width="10"
          height="6"
          viewBox="0 0 10 6"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M1 1l4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <ul id={panelId} className="topnav-panel" hidden={!open}>
        {open &&
          items.map((i) => (
            <li key={i.to}>
              <NavLink to={i.to} onClick={() => setOpen(false)}>
                {i.label}
              </NavLink>
            </li>
          ))}
      </ul>
    </div>
  );
}
