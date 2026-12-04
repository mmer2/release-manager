import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from "react";
import { ApiError } from "../api/client";
import { errorMessage } from "../app/format";
import {
  useSetComponentDestinations,
  type Release,
  type ReleaseDestination,
  type ReleaseEntry,
} from "./api";
import { useReleaseNotice } from "./notice";
import { useReportDirty } from "./SectionEdit";

/** "Europe (EU)": the name people know, with the code the meta lines use. */
export function destinationLabel(d: { name: string; code: string }): string {
  return `${d.name} (${d.code})`;
}

/**
 * Where an entry deploys. "All destinations" only when the entry follows the release's whole
 * list (including destinations added later); ticking every current one is a limit, shown as codes
 * in the release's destination order, as the Destinations list and the checkboxes show them.
 */
export function EntryScope({
  entry,
  destinations,
}: {
  entry: ReleaseEntry;
  destinations: ReleaseDestination[];
}) {
  if (entry.all_destinations) return <>All destinations</>;
  if (entry.destinations.length === 0) {
    return <span className="entry-scope-none">Goes to no destinations</span>;
  }
  const ids = new Set(entry.destinations.map((d) => d.id));
  const codes = destinations.filter((d) => ids.has(d.id)).map((d) => d.destination.code);
  return <>{codes.join(", ")}</>;
}

/** The checkboxes tell the truth, so the one thing worth saying is what "all" covers. */
export const SCOPE_HINT = "Ticking every destination includes ones added later.";

/** A component's scope as the API takes it. */
export type Scope =
  { all_destinations: true } | { all_destinations: false; destination_ids: string[] };

/**
 * What a set of ticks means: every box ticked is "all" (including later destinations), anything
 * else is exactly the ticked ones, and none ticked goes nowhere. With nothing to tick there is
 * no limit to express, so it stays "all".
 */
export function scopeFromTicks(options: string[], ticked: string[]): Scope {
  const chosen = options.filter((id) => ticked.includes(id));
  return chosen.length === options.length
    ? { all_destinations: true }
    : { all_destinations: false, destination_ids: chosen };
}

/**
 * Ticks among options that can change while a form is open (destinations are added and removed
 * beside it). Starts with every box ticked and re-fits during render: "all" takes in a new
 * option, a narrowed choice keeps its own, and a removed option drops out.
 */
export function useFittedTicks(options: string[]): [string[], (next: string[]) => void] {
  const [ticked, setTicked] = useState<string[]>(options);
  const optionsKey = options.join(" ");
  const [fittedTo, setFittedTo] = useState(optionsKey);
  if (fittedTo !== optionsKey) {
    const before = fittedTo ? fittedTo.split(" ") : [];
    const wasAll = before.every((id) => ticked.includes(id));
    setFittedTo(optionsKey);
    setTicked(wasAll ? options : options.filter((id) => ticked.includes(id)));
  }
  return [ticked, setTicked];
}

export interface CheckOption {
  id: string;
  label: string;
}

interface CheckGroupProps {
  legend: string;
  options: CheckOption[];
  ticked: string[];
  onChange: (ticked: string[]) => void;
  hint?: string;
  error?: string;
  /** Receives the first checkbox, so an opened group (or one in error) can take focus. */
  firstRef?: Ref<HTMLInputElement>;
}

/** A fieldset of house checkboxes; ticks are reported in the options' order. */
export function CheckGroup({
  legend,
  options,
  ticked,
  onChange,
  hint,
  error,
  firstRef,
}: CheckGroupProps) {
  const id = useId();
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  function toggle(optionId: string, on: boolean) {
    const next = new Set(ticked);
    if (on) next.add(optionId);
    else next.delete(optionId);
    onChange(options.map((o) => o.id).filter((x) => next.has(x)));
  }
  return (
    <fieldset className="check-group" aria-describedby={describedBy}>
      <legend>{legend}</legend>
      <ul className="check-list">
        {options.map((o, index) => (
          <li key={o.id}>
            <label className="check">
              <input
                type="checkbox"
                ref={index === 0 ? firstRef : undefined}
                checked={ticked.includes(o.id)}
                aria-invalid={error ? true : undefined}
                onChange={(e) => toggle(o.id, e.target.checked)}
              />
              <span>{o.label}</span>
            </label>
          </li>
        ))}
      </ul>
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
    </fieldset>
  );
}

interface ChecklistProps {
  destinations: ReleaseDestination[];
  ticked: string[];
  onChange: (ticked: string[]) => void;
  error?: string;
  firstRef?: Ref<HTMLInputElement>;
  /** What ticking means here; defaults to a component's scope rule. */
  hint?: string;
}

/** Ticks among the release's destinations, kept in the release's order. */
export function DestinationChecklist({
  destinations,
  hint = SCOPE_HINT,
  ...rest
}: ChecklistProps) {
  return (
    <CheckGroup
      legend="Destinations"
      options={destinations.map((d) => ({
        id: d.id,
        label: destinationLabel(d.destination),
      }))}
      hint={hint}
      {...rest}
    />
  );
}

/** The server's message for destination_ids, when that is what it rejected. */
export function scopeFieldError(error: unknown): string | undefined {
  return error instanceof ApiError
    ? error.fields?.find((f) => f.field === "destination_ids")?.message
    : undefined;
}

interface ScopeFormProps {
  release: Release;
  entry: ReleaseEntry;
  /** Closes the form, after a save or without one. */
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Changes which of the release's destinations an entry deploys to. */
export function ScopeForm({ release, entry, onDone, onDirtyChange }: ScopeFormProps) {
  const notice = useReleaseNotice();
  const save = useSetComponentDestinations(release.version);
  const options = release.destinations.map((d) => d.id);
  // "All" shows as every box ticked, so what the form shows is what the entry does.
  const initial = entry.all_destinations
    ? options
    : options.filter((id) => entry.destinations.some((d) => d.id === id));
  const [ticked, setTicked] = useState(initial);
  const firstRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const name = entry.component.name;

  useEffect(() => firstRef.current?.focus(), []);
  useReportDirty(
    ticked.length !== initial.length || ticked.some((id) => !initial.includes(id)),
    onDirtyChange,
  );

  const fieldError = scopeFieldError(save.error);
  const formMessage = save.error && !fieldError ? errorMessage(save.error) : null;

  useEffect(() => {
    if (save.error) (fieldError ? firstRef.current : alertRef.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    // Save does what the boxes say. A limited entry that ticks every box becomes "all" even
    // when untouched, or destinations added later would silently miss its Deploy step.
    const next = scopeFromTicks(options, ticked);
    const current = entry.destinations.map((d) => d.id);
    const unchanged = next.all_destinations
      ? entry.all_destinations
      : !entry.all_destinations &&
        next.destination_ids.length === current.length &&
        next.destination_ids.every((id) => current.includes(id));
    if (unchanged) {
      onDone();
      return;
    }
    notice.clear();
    save.mutate(
      { entryId: entry.id, ...next },
      {
        onSuccess: () => {
          notice.announce(`${name} destinations saved.`);
          onDone();
        },
      },
    );
  }

  return (
    <form
      aria-label={`Destinations for ${name}`}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form scope-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <DestinationChecklist
        destinations={release.destinations}
        ticked={ticked}
        onChange={setTicked}
        error={fieldError}
        firstRef={firstRef}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={save.isPending}
        >
          {save.isPending ? "Saving" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
