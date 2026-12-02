import { useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Markdown } from "./Markdown";

type Tab = "write" | "preview";
const TABS: { id: Tab; label: string }[] = [
  { id: "write", label: "Write" },
  { id: "preview", label: "Preview" },
];

export interface MarkdownFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  rows: number;
  textareaRef?: Ref<HTMLTextAreaElement>;
}

/** Markdown source with a Write/Preview tablist; the preview is the same renderer the runbook uses. */
export function MarkdownField({
  label,
  value,
  onChange,
  hint,
  error,
  rows,
  textareaRef,
}: MarkdownFieldProps) {
  const id = useId();
  const [tab, setTab] = useState<Tab>("write");
  const [seenError, setSeenError] = useState(error);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    write: null,
    preview: null,
  });

  // A new error must be fixable where it is shown, so it brings the source back in view. Adjusted
  // during render (not in an effect) so the textarea is visible in the same commit that focuses it.
  if (error !== seenError) {
    setSeenError(error);
    if (error) setTab("write");
  }

  const tabId = (t: Tab) => `${id}-tab-${t}`;
  const panelId = (t: Tab) => `${id}-panel-${t}`;
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TABS.findIndex((t) => t.id === tab);
    const next =
      event.key === "ArrowRight"
        ? TABS[(index + 1) % TABS.length]
        : event.key === "ArrowLeft"
          ? TABS[(index - 1 + TABS.length) % TABS.length]
          : event.key === "Home"
            ? TABS[0]
            : event.key === "End"
              ? TABS[TABS.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  }

  return (
    <div className="field md-field">
      <div className="md-field-head">
        <label htmlFor={`${id}-source`}>{label}</label>
        <div role="tablist" aria-label={`${label} view`} className="md-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={tabId(t.id)}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              aria-selected={tab === t.id}
              aria-controls={panelId(t.id)}
              tabIndex={tab === t.id ? 0 : -1}
              className="md-tab"
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKeyDown}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panelId("write")}
        aria-labelledby={tabId("write")}
        hidden={tab !== "write"}
      >
        <textarea
          id={`${id}-source`}
          ref={textareaRef}
          rows={rows}
          value={value}
          spellCheck
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <div
        role="tabpanel"
        id={panelId("preview")}
        aria-labelledby={tabId("preview")}
        hidden={tab !== "preview"}
        className="md-preview"
      >
        {value.trim() ? (
          <Markdown source={value} />
        ) : (
          <p className="md-preview-empty">Nothing to preview.</p>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
