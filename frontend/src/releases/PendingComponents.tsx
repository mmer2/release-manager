import { useEffect, useId, useRef, useState } from "react";
import { SelectField } from "../app/Field";
import { errorMessage } from "../app/format";
import type { CatalogueComponent } from "../admin/components/api";
import type { Destination } from "../admin/destinations/api";
import {
  CheckGroup,
  SCOPE_HINT,
  scopeFromTicks,
  type Scope,
} from "./ComponentDestinations";

/** A component queued in the create form, scoped among the release's ticked destinations. */
export interface PendingComponent {
  id: string;
  name: string;
  /** True: every release destination, including later ones. False: exactly `ids`. */
  all: boolean;
  /** Catalogue destination ids; used only when `all` is false. */
  ids: string[];
}

export interface RowErrors {
  component?: string;
  destinations?: string;
}

/**
 * Keeps a component's scope true to the release's destinations: a destination the release no
 * longer has drops out of its list, and a limited list that now covers every one becomes "all",
 * because every box ticked is what "all" looks like.
 */
export function fitScope(row: PendingComponent, releaseIds: string[]): PendingComponent {
  if (row.all) return row;
  const ids = releaseIds.filter((id) => row.ids.includes(id));
  if (releaseIds.length > 0 && ids.length === releaseIds.length) {
    return { ...row, all: true, ids: [] };
  }
  return { ...row, ids };
}

/** The request's shape for one pending component. */
export function pendingScope(row: PendingComponent): Scope {
  return row.all
    ? { all_destinations: true }
    : { all_destinations: false, destination_ids: row.ids };
}

function ScopeLine({
  row,
  destinations,
}: {
  row: PendingComponent;
  destinations: Destination[];
}) {
  if (row.all) return <>All destinations</>;
  if (row.ids.length === 0) {
    return <span className="entry-scope-none">Goes to no destinations</span>;
  }
  const codes = destinations.filter((d) => row.ids.includes(d.id)).map((d) => d.code);
  return <>{codes.join(", ")}</>;
}

interface Props {
  /** Active catalogue components, in name order; undefined while loading. */
  catalogue: CatalogueComponent[] | undefined;
  catalogueError: unknown;
  onRetry: () => void;
  /** The release's ticked destinations, in name order. */
  releaseDestinations: Destination[];
  rows: PendingComponent[];
  onRowsChange: (rows: PendingComponent[]) => void;
  /** Rows whose destination boxes are showing. */
  open: Set<string>;
  onOpenChange: (open: Set<string>) => void;
  errorsFor: (componentId: string) => RowErrors;
  /** Prefix for element ids, so the form can find a row's controls to focus. */
  idPrefix: string;
}

/** The Components part of the create form: a list of what will be added, and a picker. */
export function PendingComponents({
  catalogue,
  catalogueError,
  onRetry,
  releaseDestinations,
  rows,
  onRowsChange,
  open,
  onOpenChange,
  errorsFor,
  idPrefix,
}: Props) {
  const [choice, setChoice] = useState("");
  const [unchosen, setUnchosen] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);
  const legendRef = useRef<HTMLLegendElement>(null);
  // Set by Remove; the row has gone once the count changes, and focus must go somewhere real.
  const removed = useRef(false);
  const hintId = useId();

  useEffect(() => {
    if (!removed.current) return;
    removed.current = false;
    // The picker is back whenever a catalogue component is free; otherwise the heading.
    (selectRef.current ?? legendRef.current)?.focus();
  }, [rows.length]);
  const releaseIds = releaseDestinations.map((d) => d.id);
  const options = releaseDestinations.map((d) => ({
    id: d.id,
    label: `${d.name} (${d.code})`,
  }));

  const queued = new Set(rows.map((r) => r.id));
  const available = (catalogue ?? []).filter((c) => !queued.has(c.id));

  function add() {
    const chosen = available.find((c) => c.id === choice);
    if (!chosen) {
      setUnchosen(true);
      selectRef.current?.focus();
      return;
    }
    onRowsChange([...rows, { id: chosen.id, name: chosen.name, all: true, ids: [] }]);
    setChoice("");
    // Keyboard users add several in a row, so stay on the picker.
    selectRef.current?.focus();
  }

  function remove(row: PendingComponent) {
    onRowsChange(rows.filter((r) => r.id !== row.id));
    const nextOpen = new Set(open);
    nextOpen.delete(row.id);
    onOpenChange(nextOpen);
    removed.current = true;
  }

  function toggleOpen(row: PendingComponent) {
    const nextOpen = new Set(open);
    if (nextOpen.has(row.id)) nextOpen.delete(row.id);
    else nextOpen.add(row.id);
    onOpenChange(nextOpen);
  }

  function setTicks(row: PendingComponent, ticked: string[]) {
    const scope = scopeFromTicks(releaseIds, ticked);
    const next = scope.all_destinations
      ? { ...row, all: true, ids: [] }
      : { ...row, all: false, ids: scope.destination_ids };
    onRowsChange(rows.map((r) => (r.id === row.id ? next : r)));
  }

  return (
    <fieldset className="pending-components" aria-describedby={hintId}>
      <legend ref={legendRef} tabIndex={-1}>
        Components
      </legend>
      <p id={hintId} className="field-hint">
        Optional. Each goes to every destination unless you choose otherwise.
      </p>
      {rows.length > 0 && (
        <ul className="entry-list pending-list" aria-label="Components to add">
          {rows.map((row) => {
            const errors = errorsFor(row.id);
            const scopable = releaseIds.length > 0;
            const showing = scopable && open.has(row.id);
            const rowId = `${idPrefix}-${row.id}`;
            // A destinations error belongs in the boxes; with none to show, under the name.
            const nameErrors = [
              errors.component,
              showing ? undefined : errors.destinations,
            ].filter(Boolean);
            return (
              <li key={row.id} className="entry pending-entry" data-pending={row.id}>
                <div className="entry-row">
                  <div className="entry-body">
                    <p className="entry-name">{row.name}</p>
                    <p className="entry-meta">
                      <ScopeLine row={row} destinations={releaseDestinations} />
                    </p>
                    {nameErrors.length > 0 && (
                      <p id={`${rowId}-error`} className="field-error pending-error">
                        {nameErrors.join(" ")}
                      </p>
                    )}
                  </div>
                  <div className="entry-actions">
                    {scopable && (
                      <button
                        type="button"
                        className="btn btn-quiet btn-small"
                        aria-label={`Destinations for ${row.name}`}
                        aria-expanded={showing}
                        onClick={() => toggleOpen(row)}
                      >
                        Destinations…
                      </button>
                    )}
                    <button
                      type="button"
                      id={`${rowId}-remove`}
                      className="btn btn-danger-quiet btn-small"
                      aria-label={`Remove ${row.name}`}
                      aria-describedby={
                        nameErrors.length > 0 ? `${rowId}-error` : undefined
                      }
                      onClick={() => remove(row)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {showing && (
                  <div className="pending-scope">
                    <CheckGroup
                      legend="Destinations"
                      options={options}
                      ticked={row.all ? releaseIds : row.ids}
                      onChange={(ticked) => setTicks(row, ticked)}
                      hint={SCOPE_HINT}
                      error={errors.destinations}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {catalogueError ? (
        <div role="alert" className="form-alert session-error">
          <p>{errorMessage(catalogueError)}</p>
          <button type="button" className="btn btn-quiet" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : catalogue === undefined ? (
        <p className="pending-note" role="status">
          Loading components
        </p>
      ) : catalogue.length === 0 ? (
        <p className="pending-note">No active components to choose from yet.</p>
      ) : available.length === 0 ? (
        <p className="pending-note">Every active component is in the list.</p>
      ) : (
        <div className="add-component pending-add">
          <SelectField
            label="Component"
            ref={selectRef}
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value);
              setUnchosen(false);
            }}
            error={unchosen ? "Choose a component." : undefined}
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
          <button type="button" className="btn btn-quiet" onClick={add}>
            Add
          </button>
        </div>
      )}
    </fieldset>
  );
}
