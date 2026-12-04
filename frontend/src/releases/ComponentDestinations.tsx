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

/** "Europe (EU)": the name people know, with the code the meta lines use. */
export function destinationLabel(d: { name: string; code: string }): string {
  return `${d.name} (${d.code})`;
}

/**
 * Where an entry deploys. "All destinations" only when the entry follows the release's whole
 * list (including destinations added later); ticking every current one is a limit, shown as codes.
 */
export function EntryScope({ entry }: { entry: ReleaseEntry }) {
  if (entry.all_destinations) return <>All destinations</>;
  if (entry.destinations.length === 0) {
    return <span className="entry-scope-none">Goes to no destinations</span>;
  }
  return <>{entry.destinations.map((d) => d.code).join(", ")}</>;
}

/** The hint is the rule that matters: unticked means every destination, now and later. */
const SCOPE_HINT =
  "Leave all unticked to deploy to every destination, including ones added later.";

interface ChecklistProps {
  destinations: ReleaseDestination[];
  ticked: string[];
  onChange: (ticked: string[]) => void;
  error?: string;
  /** Receives the first checkbox, so an opened group can take focus. */
  firstRef?: Ref<HTMLInputElement>;
  /** What ticking means here; defaults to a component's scope rule. */
  hint?: string;
}

/** Ticks among the release's destinations, kept in the release's order. */
export function DestinationChecklist({
  destinations,
  ticked,
  onChange,
  error,
  firstRef,
  hint = SCOPE_HINT,
}: ChecklistProps) {
  const id = useId();
  const describedBy = [`${id}-hint`, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  function toggle(rdId: string, on: boolean) {
    const next = new Set(ticked);
    if (on) next.add(rdId);
    else next.delete(rdId);
    onChange(destinations.map((d) => d.id).filter((x) => next.has(x)));
  }
  return (
    <fieldset className="check-group" aria-describedby={describedBy}>
      <legend>Destinations</legend>
      <ul className="check-list">
        {destinations.map((d, index) => (
          <li key={d.id}>
            <label className="check">
              <input
                type="checkbox"
                ref={index === 0 ? firstRef : undefined}
                checked={ticked.includes(d.id)}
                onChange={(e) => toggle(d.id, e.target.checked)}
              />
              <span>{destinationLabel(d.destination)}</span>
            </label>
          </li>
        ))}
      </ul>
      <p id={`${id}-hint`} className="field-hint">
        {hint}
      </p>
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </fieldset>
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
}

/** Changes which of the release's destinations an entry deploys to. */
export function ScopeForm({ release, entry, onDone }: ScopeFormProps) {
  const notice = useReleaseNotice();
  const save = useSetComponentDestinations(release.version);
  const initial = entry.all_destinations ? [] : entry.destinations.map((d) => d.id);
  const [ticked, setTicked] = useState(initial);
  const firstRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const name = entry.component.name;
  const noteId = useId();
  // The form opens with nothing ticked either way, so say plainly that saving widens it.
  const goesNowhere = !entry.all_destinations && entry.destinations.length === 0;

  useEffect(() => firstRef.current?.focus(), []);

  const fieldError = scopeFieldError(save.error);
  const formMessage = save.error && !fieldError ? errorMessage(save.error) : null;

  useEffect(() => {
    if (save.error) (fieldError ? firstRef.current : alertRef.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    // Nothing ticked means "all", so a "no destinations" entry saved untouched does change.
    const unchanged =
      ticked.length === 0
        ? entry.all_destinations
        : !entry.all_destinations &&
          ticked.length === initial.length &&
          ticked.every((x) => initial.includes(x));
    if (unchanged) {
      onDone();
      return;
    }
    notice.clear();
    save.mutate(
      // Task 8b reworks this form; until then nothing ticked still means all.
      ticked.length === 0
        ? { entryId: entry.id, all_destinations: true }
        : { entryId: entry.id, all_destinations: false, destination_ids: ticked },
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
      {goesNowhere && (
        <p id={noteId} className="scope-widen-note">
          This component goes to no destinations. Saving with nothing ticked sends it to
          every destination.
        </p>
      )}
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={save.isPending}
          aria-describedby={goesNowhere ? noteId : undefined}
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
