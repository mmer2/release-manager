import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import { ConfirmStrip } from "../app/ConfirmStrip";
import { Field, SelectField } from "../app/Field";
import { errorMessage, formatPlannedDate } from "../app/format";
import { useDestinations } from "../admin/destinations/api";
import {
  useAddReleaseDestination,
  usePlanReleaseDestination,
  useRemoveReleaseDestination,
  type Release,
  type ReleaseDestination,
} from "./api";
import { destinationLabel } from "./ComponentDestinations";
import { runbookSearch, type FocusTabState } from "./releaseAddress";
import { StatusPill } from "../app/StatusPill";
import {
  DESTINATION_STATUS_LABEL,
  DESTINATION_STATUS_TONE,
  DestinationProgress,
} from "./DestinationProgress";
import { HELD_REASON, useReleaseDraft, useReleaseNotice } from "./notice";
import { EditToggle, heldProps, useEditMode, useReportDirty } from "./SectionEdit";

type Open = { kind: "add" } | { kind: "plan" | "remove"; id: string };

export const PARTIAL_DATE = "Enter a full date.";

/**
 * A half-typed date input reports an empty value, which would read as "no date" (and clear one).
 * The browser flags it as badInput, so refuse it instead of sending.
 */
export function isPartialDate(input: HTMLInputElement | null): boolean {
  return input?.validity.badInput ?? false;
}

/**
 * A half-typed date leaves the value empty, so only the field's validity shows the typing. Check
 * it as keys land and as focus leaves, so a half-typed date still counts as unsaved input.
 */
function trackPartial(set: (partial: boolean) => void) {
  const sync = (e: { currentTarget: HTMLInputElement }) =>
    set(isPartialDate(e.currentTarget));
  return { onKeyUp: sync, onInput: sync, onBlur: sync };
}

interface Props {
  release: Release;
  /**
   * Release in Planning and manage_releases. Destination writes don't bump the release's
   * row_version, so unlike links they aren't held while the Edit release draft is dirty.
   */
  editable: boolean;
}

export function ReleaseDestinations({ release, editable }: Props) {
  const headingId = useId();
  const toolsId = useId();
  const captionId = useId();
  const notice = useReleaseNotice();
  const [open, setOpen] = useState<Open | null>(null);
  const [dirty, setDirty] = useState(false);
  useReleaseDraft(dirty);
  const mode = useEditMode();
  const tools = editable && mode.editing;
  // Losing the right to edit (the release went read-only) ends edit mode, so a reopen starts at rest.
  if (!editable && (mode.editing || open)) {
    mode.setEditing(false);
    setOpen(null);
  }
  const remove = useRemoveReleaseDestination(release.version);
  const addButton = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const destinations = release.destinations;

  // A read-only release (cancelled under us) drops any open form or question.
  const active = tools ? open : null;

  function close(focusId?: string) {
    setOpen(null);
    queueMicrotask(() =>
      // With nothing left to add there is no Add button; the heading keeps focus in the section.
      (
        (focusId ? document.getElementById(focusId) : null) ??
        addButton.current ??
        headingRef.current
      )?.focus(),
    );
  }

  return (
    <section className="release-section" aria-labelledby={headingId}>
      <div className="section-head">
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="section-title">
          Destinations
        </h2>
        {editable && (
          <EditToggle
            noun="destinations"
            editing={mode.editing}
            held={dirty}
            heldCaptionId={captionId}
            controlsId={toolsId}
            toggleRef={mode.toggleRef}
            onEdit={() => mode.setEditing(true)}
            onDone={() => {
              setOpen(null);
              mode.finish();
            }}
          />
        )}
      </div>
      <div
        id={toolsId}
        className={tools ? "panel entry-panel is-editing" : "panel entry-panel"}
      >
        {tools && dirty && (
          <p id={captionId} className="field-hint entry-held">
            {HELD_REASON}
          </p>
        )}
        {destinations.length === 0 ? (
          <div className="entry-empty">
            <p className="entry-empty-title">No destinations yet.</p>
            {editable && (
              <p className="entry-empty-hint">
                Add where this release deploys to build its runbooks.
              </p>
            )}
          </div>
        ) : (
          <ul className="entry-list">
            {destinations.map((rd) => {
              const name = rd.destination.name;
              const archived = !rd.destination.is_active;
              const planning = active?.kind === "plan" && active.id === rd.id;
              const confirming = active?.kind === "remove" && active.id === rd.id;
              return (
                <li key={rd.id} className={archived ? "entry entry-archived" : "entry"}>
                  <div className="entry-row destination-row">
                    {/* Status leads, so every pill sits on one edge whatever the name or date;
                        the count shows only while unfinished, since Done already says it. */}
                    <div className="entry-body destination-body">
                      <StatusPill tone={DESTINATION_STATUS_TONE[rd.status]}>
                        {DESTINATION_STATUS_LABEL[rd.status]}
                      </StatusPill>
                      <div className="destination-text">
                        <p className="entry-name">
                          <Link
                            to={{ search: runbookSearch(rd.destination.code) }}
                            state={{ focusTab: true } satisfies FocusTabState}
                          >
                            {destinationLabel(rd.destination)}
                          </Link>
                          {archived && " (archived)"}
                        </p>
                        <p className="entry-meta destination-date">
                          {rd.planned_on
                            ? `Planned for ${formatPlannedDate(rd.planned_on)}`
                            : "No planned date"}
                        </p>
                      </div>
                      {rd.status !== "not_started" && rd.status !== "completed" && (
                        <DestinationProgress progress={rd} />
                      )}
                    </div>
                    {tools && (
                      <div className="entry-actions">
                        <button
                          type="button"
                          id={`destination-plan-${rd.id}`}
                          className="btn btn-quiet btn-small"
                          aria-label={`Set date for ${name}`}
                          aria-expanded={planning}
                          {...heldProps(dirty, captionId, confirming)}
                          onClick={() => {
                            if (confirming || dirty) return;
                            setOpen(planning ? null : { kind: "plan", id: rd.id });
                          }}
                        >
                          Set date
                        </button>
                        {/* A started runbook (failure history included) can't be removed. */}
                        {rd.status === "not_started" && (
                          <button
                            type="button"
                            id={`destination-remove-${rd.id}`}
                            className="btn btn-danger-quiet btn-small"
                            aria-label={`Remove ${name}`}
                            {...heldProps(dirty, captionId, confirming)}
                            onClick={() => {
                              if (confirming || dirty) return;
                              remove.reset();
                              setOpen({ kind: "remove", id: rd.id });
                            }}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {confirming && (
                    <>
                      <ConfirmStrip
                        label={`Remove ${name}`}
                        question={`Remove ${name} and its runbook from this release?`}
                        busy={remove.isPending}
                        onKeep={() => close(`destination-remove-${rd.id}`)}
                        onConfirm={() => {
                          notice.clear();
                          remove.mutate(rd.id, {
                            onSuccess: () => {
                              notice.announce(`${name} removed.`);
                              close();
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
                  {planning && (
                    <div className="entry-panel-form">
                      <PlanForm
                        release={release}
                        destination={rd}
                        onDone={() => close(`destination-plan-${rd.id}`)}
                        onDirtyChange={setDirty}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {tools && (
          <AddDestination
            release={release}
            open={active?.kind === "add"}
            addButton={addButton}
            onOpen={() => setOpen({ kind: "add" })}
            onDone={() => close()}
            onDirtyChange={setDirty}
            heldCaptionId={dirty ? captionId : undefined}
          />
        )}
      </div>
    </section>
  );
}

interface PlanFormProps {
  release: Release;
  destination: ReleaseDestination;
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Sets or clears one destination's planned date. An emptied field also clears it. */
function PlanForm({ release, destination, onDone, onDirtyChange }: PlanFormProps) {
  const notice = useReleaseNotice();
  const plan = usePlanReleaseDestination(release.version);
  const [value, setValue] = useState(destination.planned_on ?? "");
  const dateRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const name = destination.destination.name;

  useEffect(() => dateRef.current?.focus(), []);
  const [typing, setTyping] = useState(false);
  useReportDirty(value !== (destination.planned_on ?? "") || typing, onDirtyChange);

  const failure = plan.error instanceof ApiError ? plan.error : null;
  const [partial, setPartial] = useState(false);
  const dateError = partial
    ? PARTIAL_DATE
    : failure?.fields?.find((f) => f.field === "planned_on")?.message;
  const formMessage = plan.error && !dateError ? errorMessage(plan.error) : null;

  useEffect(() => {
    if (plan.error) (dateError ? dateRef.current : alertRef.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.error]);

  function submit(plannedOn: string | null) {
    if (plan.isPending) return;
    if (plannedOn === destination.planned_on) {
      onDone();
      return;
    }
    notice.clear();
    plan.mutate(
      { id: destination.id, planned_on: plannedOn },
      {
        onSuccess: () => {
          notice.announce("Planned date saved.");
          onDone();
        },
      },
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (isPartialDate(dateRef.current)) {
      plan.reset();
      setPartial(true);
      dateRef.current?.focus();
      return;
    }
    setPartial(false);
    submit(value || null);
  }

  return (
    <form
      aria-label={`Planned date for ${name}`}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form destination-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <Field
        label="Planned date"
        name="planned_on"
        type="date"
        ref={dateRef}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setPartial(false);
        }}
        {...trackPartial(setTyping)}
        error={dateError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={plan.isPending}
        >
          {plan.isPending ? "Saving" : "Save"}
        </button>
        {destination.planned_on && (
          <button
            type="button"
            className="btn btn-quiet btn-small"
            aria-disabled={plan.isPending}
            onClick={() => submit(null)}
          >
            Clear
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface AddProps {
  release: Release;
  open: boolean;
  addButton: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Set while a date form has unsaved changes; opening the add form waits for it. */
  heldCaptionId?: string;
}

/** The foot of the list: the Add destination button, its form, or why there is nothing to add. */
function AddDestination({
  release,
  open,
  addButton,
  onOpen,
  onDone,
  onDirtyChange,
  heldCaptionId,
}: AddProps) {
  const catalogue = useDestinations();

  if (catalogue.isPending) {
    return <p className="entry-foot entry-foot-note">Loading destinations</p>;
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

  const inRelease = new Set(release.destinations.map((rd) => rd.destination.id));
  // Archived destinations can't join a release, and each joins at most once.
  const available = catalogue.data
    .filter((d) => d.is_active && !inRelease.has(d.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  if (available.length === 0) {
    return (
      <p className="entry-foot entry-foot-note">
        Every active destination is already in this release.
      </p>
    );
  }
  if (open) {
    return (
      <div className="entry-panel-form entry-foot-form">
        <AddDestinationForm
          release={release}
          available={available}
          onDone={onDone}
          onDirtyChange={onDirtyChange}
        />
      </div>
    );
  }
  return (
    <div className="entry-foot">
      <button
        type="button"
        ref={addButton}
        className="btn btn-quiet btn-small"
        {...heldProps(!!heldCaptionId, heldCaptionId ?? "")}
        onClick={() => {
          if (!heldCaptionId) onOpen();
        }}
      >
        Add destination
      </button>
    </div>
  );
}

interface AddFormProps {
  release: Release;
  available: { id: string; name: string; code: string }[];
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function AddDestinationForm({ release, available, onDone, onDirtyChange }: AddFormProps) {
  const notice = useReleaseNotice();
  const add = useAddReleaseDestination(release.version);
  const [choice, setChoice] = useState("");
  const [plannedOn, setPlannedOn] = useState("");
  const [unchosen, setUnchosen] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => selectRef.current?.focus(), []);
  const [typing, setTyping] = useState(false);
  useReportDirty(choice !== "" || plannedOn !== "" || typing, onDirtyChange);

  const failure = add.error instanceof ApiError ? add.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const choiceError = unchosen ? "Choose a destination." : fieldMessage("destination_id");
  const [partial, setPartial] = useState(false);
  const dateError = partial ? PARTIAL_DATE : fieldMessage("planned_on");
  const formMessage =
    add.error && !choiceError && !dateError ? errorMessage(add.error) : null;

  useEffect(() => {
    if (!add.error) return;
    (choiceError
      ? selectRef.current
      : dateError
        ? dateRef.current
        : alertRef.current
    )?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (add.isPending) return;
    const chosen = available.find((d) => d.id === choice);
    if (!chosen) {
      add.reset();
      setUnchosen(true);
      selectRef.current?.focus();
      return;
    }
    if (isPartialDate(dateRef.current)) {
      add.reset();
      setPartial(true);
      dateRef.current?.focus();
      return;
    }
    setPartial(false);
    notice.clear();
    add.mutate(
      { destination_id: chosen.id, ...(plannedOn ? { planned_on: plannedOn } : {}) },
      {
        onSuccess: () => {
          notice.announce(`${chosen.name} added.`);
          onDone();
        },
      },
    );
  }

  return (
    <form
      aria-label="Add destination"
      onSubmit={onSubmit}
      noValidate
      className="form inline-form destination-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <SelectField
        label="Destination"
        name="destination_id"
        ref={selectRef}
        value={choice}
        onChange={(e) => {
          setChoice(e.target.value);
          setUnchosen(false);
        }}
        error={choiceError}
      >
        <option value="" disabled>
          Choose a destination
        </option>
        {available.map((d) => (
          <option key={d.id} value={d.id}>
            {destinationLabel(d)}
          </option>
        ))}
      </SelectField>
      <Field
        label="Planned date"
        name="planned_on"
        type="date"
        ref={dateRef}
        hint="Optional. You can set it later."
        value={plannedOn}
        onChange={(e) => {
          setPlannedOn(e.target.value);
          setPartial(false);
        }}
        {...trackPartial(setTyping)}
        error={dateError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={add.isPending}
        >
          {add.isPending ? "Adding" : "Add"}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
