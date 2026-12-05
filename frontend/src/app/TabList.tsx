import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  /** Accessible name when the visible label is a short form, e.g. "Europe (EU)" for "EU". */
  name?: string;
  /** What the tab shows in place of the plain label, e.g. the label with its progress. */
  content?: ReactNode;
}

interface Props<T extends string> {
  tabs: readonly TabSpec<T>[];
  selected: T;
  onSelect: (tab: T) => void;
  /** Accessible name of the tablist. */
  label: string;
  tabId: (tab: T) => string;
  panelId: (tab: T) => string;
  className: string;
  tabClassName: string;
}

/**
 * A real ARIA tablist: one tab in the Tab order, arrows/Home/End move between tabs and select
 * them. The caller renders the matching role="tabpanel" elements with the same ids.
 */
export function TabList<T extends string>({
  tabs,
  selected,
  onSelect,
  label,
  tabId,
  panelId,
  className,
  tabClassName,
}: Props<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = tabs.findIndex((t) => t.id === selected);
    const next =
      event.key === "ArrowRight"
        ? tabs[(index + 1) % tabs.length]
        : event.key === "ArrowLeft"
          ? tabs[(index - 1 + tabs.length) % tabs.length]
          : event.key === "Home"
            ? tabs[0]
            : event.key === "End"
              ? tabs[tabs.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    refs.current.get(next.id)?.focus();
  }

  return (
    <div role="tablist" aria-label={label} className={className}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={tabId(t.id)}
          ref={(el) => {
            if (el) refs.current.set(t.id, el);
            else refs.current.delete(t.id);
          }}
          aria-label={t.name}
          aria-selected={selected === t.id}
          aria-controls={panelId(t.id)}
          tabIndex={selected === t.id ? 0 : -1}
          className={tabClassName}
          onClick={() => onSelect(t.id)}
          onKeyDown={onKeyDown}
        >
          {t.content ?? t.label}
        </button>
      ))}
    </div>
  );
}
