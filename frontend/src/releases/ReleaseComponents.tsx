import { useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { ConfirmStrip } from "../app/ConfirmStrip";
import { SelectField } from "../app/Field";
import { errorMessage, formatDay } from "../app/format";
import { useComponents } from "../admin/components/api";
import {
  useAddReleaseComponent,
  useRemoveReleaseComponent,
  type Release,
  type ReleaseEntry,
} from "./api";
import { useReleaseNotice } from "./notice";

interface Props {
  release: Release;
  /** The user may add components (writable release, add_release_components). */
  canAdd: boolean;
  /** Whether the user may remove this entry (writable release, own entry or edit-any). */
  canRemove: (entry: ReleaseEntry) => boolean;
}

export function ReleaseComponents({ release, canAdd, canRemove }: Props) {
  const notice = useReleaseNotice();
  const headingId = useId();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const remove = useRemoveReleaseComponent(release.version);
  const entries = release.components;

  function keep(entryId: string) {
    setConfirmingId(null);
    queueMicrotask(() => document.getElementById(`entry-remove-${entryId}`)?.focus());
  }

  return (
    <section className="release-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        Components
      </h2>
      <div className="panel entry-panel">
        {entries.length === 0 ? (
          <p className="entry-empty">No components yet.</p>
        ) : (
          <ul className="entry-list">
            {entries.map((entry) => {
              const name = entry.component.name;
              const archived = !entry.component.is_active;
              const removable = canRemove(entry);
              const confirming = removable && confirmingId === entry.id;
              return (
                <li
                  key={entry.id}
                  className={archived ? "entry entry-archived" : "entry"}
                >
                  <div className="entry-row">
                    <div className="entry-body">
                      <p className="entry-name">
                        {archived ? `${name} (archived)` : name}
                      </p>
                      <p className="entry-meta">
                        {"Added by "}
                        {entry.added_by.display_name}
                        {" · "}
                        <time dateTime={entry.added_at}>{formatDay(entry.added_at)}</time>
                      </p>
                    </div>
                    {removable && (
                      <div className="entry-actions">
                        <button
                          type="button"
                          id={`entry-remove-${entry.id}`}
                          className="btn btn-danger-quiet btn-small"
                          aria-label={`Remove ${name}`}
                          aria-disabled={confirming}
                          onClick={() => {
                            if (confirming) return;
                            remove.reset();
                            setConfirmingId(entry.id);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  {confirming && (
                    <>
                      <ConfirmStrip
                        label={`Remove ${name}`}
                        question={`Remove "${name}" from this release?`}
                        busy={remove.isPending}
                        onKeep={() => keep(entry.id)}
                        onConfirm={() => {
                          notice.clear();
                          remove.mutate(entry.id, {
                            onSuccess: () => {
                              setConfirmingId(null);
                              notice.announce(`${name} removed.`);
                            },
                          });
                        }}
                      />
                      {remove.error && (
                        <p role="alert" className="form-alert entry-alert">
                          {errorMessage(remove.error)}
                        </p>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {canAdd && <AddComponent release={release} />}
      </div>
    </section>
  );
}

function AddComponent({ release }: { release: Release }) {
  const notice = useReleaseNotice();
  const catalogue = useComponents();
  const add = useAddReleaseComponent(release.version);
  const [choice, setChoice] = useState("");
  const [unchosen, setUnchosen] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);

  const inRelease = new Set(release.components.map((e) => e.component.id));
  // Archived components can't join a release, and each component joins at most once.
  const available = (catalogue.data ?? [])
    .filter((c) => c.is_active && !inRelease.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const failure = add.error instanceof ApiError ? add.error : null;
  const fieldError = failure?.fields?.find((f) => f.field === "component_id")?.message;
  const selectError = unchosen ? "Choose a component." : fieldError;
  const formMessage = add.error && !fieldError ? errorMessage(add.error) : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (add.isPending) return;
    const chosen = available.find((c) => c.id === choice);
    if (!chosen) {
      add.reset();
      setUnchosen(true);
      selectRef.current?.focus();
      return;
    }
    notice.clear();
    add.mutate(
      { component_id: chosen.id },
      {
        onSuccess: () => {
          setChoice("");
          notice.announce(`${chosen.name} added.`);
          selectRef.current?.focus();
        },
      },
    );
  }

  if (catalogue.isPending) {
    return <p className="entry-foot entry-foot-note">Loading components</p>;
  }
  if (catalogue.isError) {
    return (
      <div role="alert" className="form-alert session-error entry-alert">
        <p>{errorMessage(catalogue.error)}</p>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => void catalogue.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }
  if (available.length === 0) {
    return (
      <p className="entry-foot entry-foot-note">
        Every active component is already in this release.
      </p>
    );
  }

  return (
    <form
      aria-label="Add component"
      onSubmit={onSubmit}
      noValidate
      className="entry-foot add-component"
    >
      {formMessage && (
        <p role="alert" className="form-alert add-component-alert">
          {formMessage}
        </p>
      )}
      <SelectField
        label="Component"
        name="component_id"
        ref={selectRef}
        value={choice}
        onChange={(e) => {
          setChoice(e.target.value);
          setUnchosen(false);
        }}
        error={selectError}
      >
        <option value="" disabled>
          Choose a component
        </option>
        {available.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </SelectField>
      <button type="submit" className="btn btn-primary" aria-disabled={add.isPending}>
        {add.isPending ? "Adding" : "Add"}
      </button>
    </form>
  );
}
