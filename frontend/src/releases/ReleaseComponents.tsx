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
import {
  DestinationChecklist,
  EntryScope,
  ScopeForm,
  scopeFieldError,
  scopeFromTicks,
  useFittedTicks,
} from "./ComponentDestinations";
import { HELD_REASON, useReleaseDraft, useReleaseNotice } from "./notice";
import { EditToggle, heldProps, useEditMode, useReportDirty } from "./SectionEdit";

interface Props {
  release: Release;
  /** The user may add components (release in Planning, add_release_components). */
  canAdd: boolean;
  /**
   * Whether the user may remove this entry (release in Planning, own entry or edit-any). The same
   * people may change where it deploys.
   */
  canRemove: (entry: ReleaseEntry) => boolean;
}

type Open = { kind: "scope" | "remove"; id: string };

export function ReleaseComponents({ release, canAdd, canRemove }: Props) {
  const notice = useReleaseNotice();
  const headingId = useId();
  const toolsId = useId();
  const captionId = useId();
  const [open, setOpen] = useState<Open | null>(null);
  const [scopeDirty, setScopeDirty] = useState(false);
  const [pickerDirty, setPickerDirty] = useState(false);
  const dirty = scopeDirty || pickerDirty;
  useReleaseDraft(dirty);
  const remove = useRemoveReleaseComponent(release.version);
  const entries = release.components;
  const mode = useEditMode();
  // Edit appears only where there is something this person may change.
  const editable = canAdd || entries.some(canRemove);
  const tools = editable && mode.editing;
  // Losing the right to edit (the release went read-only) ends edit mode, so a reopen starts at rest.
  if (!editable && (mode.editing || open)) {
    mode.setEditing(false);
    setOpen(null);
  }

  function close(focusId: string) {
    setOpen(null);
    queueMicrotask(() => document.getElementById(focusId)?.focus());
  }

  return (
    <section className="release-section" aria-labelledby={headingId}>
      <div className="section-head">
        <h2 id={headingId} className="section-title">
          Components
        </h2>
        {editable && (
          <EditToggle
            noun="components"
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
        {/* The picker's own caption sits in its foot, so choosing doesn't push the list down. */}
        {tools && scopeDirty && (
          <p id={captionId} className="field-hint entry-held">
            {HELD_REASON}
          </p>
        )}
        {entries.length === 0 ? (
          <p className="entry-empty">No components yet.</p>
        ) : (
          <ul className="entry-list">
            {entries.map((entry) => {
              const name = entry.component.name;
              const archived = !entry.component.is_active;
              const removable = tools && canRemove(entry);
              const confirming =
                removable && open?.kind === "remove" && open.id === entry.id;
              // Scope only means something once the release has destinations to choose from.
              const scopable = removable && release.destinations.length > 0;
              const scoping = scopable && open?.kind === "scope" && open.id === entry.id;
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
                        {entry.component.team && (
                          <>
                            {entry.component.team}
                            {" · "}
                          </>
                        )}
                        {"Added by "}
                        {entry.added_by.display_name}
                        {" · "}
                        <time dateTime={entry.added_at}>{formatDay(entry.added_at)}</time>
                        {" · "}
                        <EntryScope entry={entry} destinations={release.destinations} />
                      </p>
                    </div>
                    {removable && (
                      <div className="entry-actions">
                        {scopable && (
                          <button
                            type="button"
                            id={`entry-scope-${entry.id}`}
                            className="btn btn-quiet btn-small"
                            aria-label={`Destinations for ${name}`}
                            aria-expanded={scoping}
                            {...heldProps(dirty, captionId, confirming)}
                            onClick={() => {
                              if (confirming || dirty) return;
                              setOpen(scoping ? null : { kind: "scope", id: entry.id });
                            }}
                          >
                            Destinations…
                          </button>
                        )}
                        <button
                          type="button"
                          id={`entry-remove-${entry.id}`}
                          className="btn btn-danger-quiet btn-small"
                          aria-label={`Remove ${name}`}
                          {...heldProps(dirty, captionId, confirming)}
                          onClick={() => {
                            if (confirming || dirty) return;
                            remove.reset();
                            setOpen({ kind: "remove", id: entry.id });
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
                        onKeep={() => close(`entry-remove-${entry.id}`)}
                        onConfirm={() => {
                          notice.speak("");
                          remove.mutate(entry.id, {
                            onSuccess: () => {
                              setOpen(null);
                              // The list shows the change in place; a visible line above the
                              // tabs would move the whole page under the pointer.
                              notice.speak(`${name} removed.`);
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
                  {scoping && (
                    <div className="entry-panel-form">
                      <ScopeForm
                        release={release}
                        entry={entry}
                        onDone={() => close(`entry-scope-${entry.id}`)}
                        onDirtyChange={setScopeDirty}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {tools && canAdd && (
          <AddComponent
            release={release}
            heldCaptionId={scopeDirty ? captionId : undefined}
            footCaptionId={pickerDirty && !scopeDirty ? captionId : undefined}
            onDirtyChange={setPickerDirty}
          />
        )}
      </div>
    </section>
  );
}

interface AddProps {
  release: Release;
  /** Set while another form in the section has unsaved changes; adding waits for it. */
  heldCaptionId?: string;
  /** Set while the picker's own input holds the rest of the section; its caption shows here. */
  footCaptionId?: string;
  onDirtyChange: (dirty: boolean) => void;
}

function AddComponent({
  release,
  heldCaptionId,
  footCaptionId,
  onDirtyChange,
}: AddProps) {
  const notice = useReleaseNotice();
  const catalogue = useComponents();
  const add = useAddReleaseComponent(release.version);
  const [choice, setChoice] = useState("");
  const [unchosen, setUnchosen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const options = release.destinations.map((d) => d.id);
  // Every box starts ticked: that is what "every destination" looks like. Add destination
  // sits beside the chooser, so the ticks follow the release's list while it is open.
  const [ticked, setTicked] = useFittedTicks(options);
  const selectRef = useRef<HTMLSelectElement>(null);
  const chooserId = useId();
  // A choice, or ticks narrowed from "all", is input Done would throw away.
  const dirty = choice !== "" || (choosing && ticked.length !== options.length);
  useReportDirty(dirty, onDirtyChange);
  const hasDestinations = release.destinations.length > 0;

  const inRelease = new Set(release.components.map((e) => e.component.id));
  // Archived components can't join a release, and each component joins at most once.
  const available = (catalogue.data ?? [])
    .filter((c) => c.is_active && !inRelease.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const failure = add.error instanceof ApiError ? add.error : null;
  const fieldError = failure?.fields?.find((f) => f.field === "component_id")?.message;
  const selectError = unchosen ? "Choose a component." : fieldError;
  const scopeError = scopeFieldError(add.error);
  const formMessage =
    add.error && !fieldError && !scopeError ? errorMessage(add.error) : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (add.isPending || heldCaptionId) return;
    const chosen = available.find((c) => c.id === choice);
    if (!chosen) {
      add.reset();
      setUnchosen(true);
      selectRef.current?.focus();
      return;
    }
    notice.speak("");
    // A closed chooser means every destination; open, the boxes say exactly where it goes.
    const scope = choosing ? scopeFromTicks(options, ticked) : { all_destinations: true };
    add.mutate(
      { component_id: chosen.id, ...scope },
      {
        onSuccess: () => {
          setChoice("");
          setTicked(options);
          setChoosing(false);
          // Spoken only: the new entry appears in the list just above the picker.
          notice.speak(`${chosen.name} added.`);
          selectRef.current?.focus();
        },
      },
    );
  }

  /** Lets go of the choice and any narrowed ticks: the way out while Done is held. */
  function onCancel() {
    setChoice("");
    setTicked(options);
    setChoosing(false);
    setUnchosen(false);
    add.reset();
    selectRef.current?.focus();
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
        {/* Once something is chosen, choosing the prompt again is how to let go of it. */}
        <option value="" disabled={choice === ""}>
          Choose a component
        </option>
        {available.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </SelectField>
      <button
        type="submit"
        className="btn btn-primary"
        {...heldProps(!!heldCaptionId, heldCaptionId ?? "", add.isPending)}
      >
        {add.isPending ? "Adding" : "Add"}
      </button>
      {dirty && (
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      )}
      {hasDestinations && (
        <div className="add-component-scope">
          <button
            type="button"
            className="btn-text disclosure"
            aria-expanded={choosing}
            aria-controls={choosing ? chooserId : undefined}
            onClick={() => {
              // Collapsed means "every destination", so hidden ticks must not ride along; and
              // the release's destinations may have changed since the chooser was last open.
              setTicked(options);
              setChoosing(!choosing);
            }}
          >
            Choose destinations
          </button>
          {choosing && (
            <div id={chooserId}>
              <DestinationChecklist
                destinations={release.destinations}
                ticked={ticked}
                onChange={setTicked}
                error={scopeError}
              />
            </div>
          )}
        </div>
      )}
      {footCaptionId && (
        <p id={footCaptionId} className="field-hint add-component-held">
          {HELD_REASON}
        </p>
      )}
    </form>
  );
}
