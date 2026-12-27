import {
  useCallback,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  DndContext,
  closestCenter,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ApiError } from "../api/client";
import { errorMessage, formatPlannedDate } from "../app/format";
import { PhaseSection } from "../app/PhaseSection";
import {
  editId,
  handleId,
  removeId,
  SortableStep,
  useStepSensors,
} from "../app/SortableStep";
import { TabList, type TabSpec } from "../app/TabList";
import {
  RUNBOOK_PHASES,
  RUNBOOK_PHASE_LABEL,
  runbookKey,
  useRemoveRunbookStep,
  useReorderRunbook,
  useRunbook,
  useRunbookWritePending,
  type Release,
  type RunbookDestination,
  type RunbookPhase,
  type RunbookStep,
} from "./api";
import { destinationLabel } from "./ComponentDestinations";
import { DestinationProgress, progressWords } from "./DestinationProgress";
import { useReleaseDraft, useReleaseNotice } from "./notice";
import { DESTINATION_PARAM } from "./releaseAddress";
import { RunbookStepForm } from "./RunbookStepForm";
import { EditToggle } from "./SectionEdit";
import { PipelineLink, takesPipelineUrl } from "./PipelineLink";
import { StepNote } from "./StepNote";
import { useStepStatusControl } from "./StepStatusControl";

export interface RunbookAbilities {
  /** Reorder any step (manage_releases, while the plan is open). */
  reorder: boolean;
  /** Add an ad hoc step (add_release_components, while the plan is open or in progress). */
  add: boolean;
  /** "all": edit or remove this step. "pipeline": change only its pipeline link. */
  change: (step: RunbookStep) => "all" | "pipeline" | false;
  /** Change any step's status (update_steps on a writable release that has left Planning). */
  record: boolean;
  /** Write any step's notes (update_steps on a writable release, Planning included). */
  notes: boolean;
}

type OpenForm = { kind: "add"; rdId: string } | { kind: "edit"; id: string } | null;

const addButtonId = (rdId: string) => `add-step-${rdId}`;
const editToggleId = (rdId: string) => `edit-runbook-${rdId}`;
const heldCaptionId = (rdId: string, phase: RunbookPhase) => `held-${rdId}-${phase}`;

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "To move a step, press Space or Enter, then use the Up and Down arrow keys; a step stays in its phase. Press Space or Enter again to drop it, or Escape to put it back.",
};

/** Removing a component's Deploy step also stops that component going there, so say so. */
function removeQuestion(step: RunbookStep, destinationName: string): string {
  const question = `Remove "${step.title}" from ${destinationName}?`;
  if (step.source !== "component" || !step.component) return question;
  return `${question} ${step.component.name} will no longer go to ${destinationName}.`;
}

/** Where a step came from, only when that adds something: a renamed Deploy step names its
 *  component. Template steps, ad hoc steps and Deploy steps that still name their component say
 *  nothing. */
function sourceLine(step: RunbookStep): string | null {
  if (step.source !== "component") return null;
  if (!step.component) return "Deploys a component";
  const named = step.title
    .toLocaleLowerCase()
    .includes(step.component.name.toLocaleLowerCase());
  return named ? null : `Deploys ${step.component.name}`;
}

/** Focus the first of these that is on the page; steps and controls come and go with writes. */
function focusFirst(ids: (string | null | undefined)[]) {
  queueMicrotask(() => {
    for (const id of ids) {
      const el = id ? document.getElementById(id) : null;
      if (el) {
        el.focus();
        return;
      }
    }
  });
}

interface Props {
  release: Release;
  /** The tab has been shown, so the runbook may load. */
  enabled: boolean;
  can: RunbookAbilities;
}

export function RunbookTab({ release, enabled, can }: Props) {
  const version = release.version;
  const client = useQueryClient();
  const notice = useReleaseNotice();
  const runbook = useRunbook(version, enabled);
  const reorder = useReorderRunbook(version);
  const remove = useRemoveRunbookStep(version);
  const writePending = useRunbookWritePending(version);
  const id = useId();
  const [params, setParams] = useSearchParams();
  const selectedCode = params.get(DESTINATION_PARAM)?.toUpperCase() ?? null;
  const [openForm, setOpenForm] = useState<OpenForm>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // Edit mode is per destination: each runbook shows its steps only until asked for its tools.
  const [editing, setEditing] = useState<ReadonlySet<string>>(() => new Set());
  const onDirtyChange = useCallback((value: boolean) => setDirty(value), []);
  const tabId = (rdId: string) => `${id}-dest-tab-${rdId}`;
  const panelId = (rdId: string) => `${id}-dest-panel-${rdId}`;

  useReleaseDraft(dirty);
  const held = dirty || writePending;
  // The tools change with the status: none once ready, a few while in progress. So a new status
  // ends edit mode, and a form never outlives the right to save it.
  const [status, setStatus] = useState(release.status);
  if (status !== release.status) {
    setStatus(release.status);
    setEditing(new Set());
    setOpenForm(null);
    setConfirmingId(null);
  }
  const writeError = reorder.error ?? remove.error;

  // Clears a finished write's error. A pending one is left alone: resetting it in TanStack Query
  // detaches the observer, so its notice, focus handoff and error alert would never arrive.
  function resetWrites() {
    for (const m of [reorder, remove]) if (!m.isPending) m.reset();
  }

  function open(form: OpenForm) {
    notice.clear();
    setConfirmingId(null);
    resetWrites();
    setOpenForm(form);
  }

  function closeForm(focusId: string) {
    setOpenForm(null);
    focusFirst([focusId]);
  }

  function reload() {
    setOpenForm(null);
    setConfirmingId(null);
    resetWrites();
    void client.invalidateQueries({ queryKey: runbookKey(version) });
  }

  function askRemove(stepId: string | null) {
    if (stepId) {
      notice.clear();
      resetWrites();
    }
    setConfirmingId(stepId);
  }

  function removeStep(rd: RunbookDestination, step: RunbookStep) {
    if (writePending) return;
    const phaseSteps = rd.phases[step.phase];
    const next = phaseSteps[phaseSteps.findIndex((s) => s.id === step.id) + 1];
    remove.mutate(
      { id: step.id, row_version: step.row_version },
      {
        onSuccess: () => {
          setConfirmingId(null);
          if (openForm?.kind === "edit" && openForm.id === step.id) setOpenForm(null);
          notice.announce(`"${step.title}" was removed.`);
          focusFirst([
            next && handleId(next.id),
            next && editId(next.id),
            addButtonId(rd.id),
            tabId(rd.id),
          ]);
        },
        onError: () => {
          setConfirmingId(null);
          // The strip held focus and is gone; hand it to the row's Remove, as Keep does, or to the
          // toggle when a refetch took the row away.
          focusFirst([removeId(step.id), editToggleId(rd.id)]);
        },
      },
    );
  }

  function startEditing(rdId: string) {
    setEditing(new Set(editing).add(rdId));
  }

  /** Leaves edit mode, closing whatever form or question is open in this destination. */
  function finishEditing(rd: RunbookDestination) {
    const inHere = (stepId: string) =>
      RUNBOOK_PHASES.some((phase) => rd.phases[phase].some((s) => s.id === stepId));
    if (
      openForm &&
      (openForm.kind === "add" ? openForm.rdId === rd.id : inHere(openForm.id))
    ) {
      setOpenForm(null);
    }
    if (confirmingId && inHere(confirmingId)) setConfirmingId(null);
    const next = new Set(editing);
    next.delete(rd.id);
    setEditing(next);
    focusFirst([editToggleId(rd.id)]);
  }

  /** The destination whose form is open, which is the one whose Done waits for it. */
  function openFormDestination(): string | null {
    if (!openForm) return null;
    if (openForm.kind === "add") return openForm.rdId;
    return (
      runbook.data?.destinations.find((rd) =>
        RUNBOOK_PHASES.some((phase) =>
          rd.phases[phase].some((s) => s.id === openForm.id),
        ),
      )?.id ?? null
    );
  }

  function saveOrder(rd: RunbookDestination, phase: RunbookPhase, ids: string[]) {
    const expected = rd.phases[phase].map((s) => s.id);
    notice.clear();
    resetWrites();
    setConfirmingId(null);
    reorder.mutate(
      { release_destination_id: rd.id, phase, ids, expected_ids: expected },
      { onSuccess: () => notice.announce("Order saved.") },
    );
  }

  if (runbook.isError && !runbook.data) {
    return (
      <div role="alert" className="form-alert session-error">
        <p>{errorMessage(runbook.error)}</p>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => void runbook.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }
  if (!runbook.data) {
    return (
      <p className="status-note" role="status">
        Loading the runbook
      </p>
    );
  }

  const destinations = runbook.data.destinations;
  const mayEdit = can.reorder || can.add;
  const formDestination = openFormDestination();
  if (destinations.length === 0) {
    return (
      <div className="panel runbook-empty">
        <p className="runbook-empty-title">No runbooks yet.</p>
        <p className="runbook-empty-hint">
          Add a destination on the Overview tab to build its runbook.
        </p>
      </div>
    );
  }

  // A destination removed elsewhere, or one the address doesn't know, falls back to the first
  // rather than an empty panel.
  const current =
    destinations.find((rd) => rd.destination.code === selectedCode) ?? destinations[0];
  const select = (rdId: string) => {
    const code = destinations.find((rd) => rd.id === rdId)?.destination.code;
    if (!code) return;
    setParams(
      (now) => {
        const next = new URLSearchParams(now);
        next.set(DESTINATION_PARAM, code);
        return next;
      },
      { replace: true },
    );
  };
  // Each tab carries its destination's progress, so the night reads at a glance across them.
  const tabs: TabSpec<string>[] = destinations.map((rd) => ({
    id: rd.id,
    label: rd.destination.code,
    name: `${destinationLabel(rd.destination)}, ${progressWords(rd)}`,
    content: (
      <DestinationProgress code={rd.destination.code} progress={rd} words={false} />
    ),
  }));

  return (
    <div className="runbook">
      {writeError && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(writeError)}</p>
          {writeError instanceof ApiError && writeError.code === "stale_row_version" && (
            <button type="button" className="btn btn-quiet" onClick={reload}>
              Reload
            </button>
          )}
        </div>
      )}
      {/* Once, above every destination: the whole runbook waits on the same thing. */}
      {release.status === "planning" && can.notes && (
        <p className="runbook-gate">
          Steps can be recorded once this release is marked ready.
        </p>
      )}
      <TabList
        tabs={tabs}
        selected={current.id}
        onSelect={select}
        label="Destinations"
        tabId={tabId}
        panelId={panelId}
        className="destination-tabs"
        tabClassName="destination-tab"
      />
      {destinations.map((rd) => (
        // Every destination stays mounted, so a half-written form survives a look elsewhere.
        <div
          key={rd.id}
          role="tabpanel"
          id={panelId(rd.id)}
          aria-labelledby={tabId(rd.id)}
          hidden={rd.id !== current.id}
          className="runbook-destination"
        >
          <div className="runbook-destination-head">
            <p className="runbook-destination-meta">
              <span className="runbook-destination-name">{rd.destination.name}</span>
              <span aria-hidden="true">·</span>
              <span>
                {rd.planned_on
                  ? `Planned for ${formatPlannedDate(rd.planned_on)}`
                  : "No planned date"}
              </span>
            </p>
            {mayEdit && (
              <EditToggle
                noun="runbook"
                text="Edit runbook"
                editing={editing.has(rd.id)}
                held={dirty && formDestination === rd.id}
                heldCaptionId={heldCaptionId(rd.id, RUNBOOK_PHASES[0])}
                controlsId={`${panelId(rd.id)}-phases`}
                id={editToggleId(rd.id)}
                onEdit={() => startEditing(rd.id)}
                onDone={() => finishEditing(rd)}
              />
            )}
          </div>
          <div
            className={editing.has(rd.id) ? "phases is-editing" : "phases"}
            id={`${panelId(rd.id)}-phases`}
          >
            {RUNBOOK_PHASES.map((phase) => (
              <RunbookPhaseSection
                key={phase}
                rd={rd}
                phase={phase}
                version={version}
                destinations={destinations}
                can={can}
                editing={editing.has(rd.id)}
                openForm={openForm}
                dirty={dirty}
                held={held}
                confirmingId={confirmingId}
                removing={remove.isPending}
                onOpen={open}
                onCloseForm={closeForm}
                onSaved={(title, verb, focusId) => {
                  closeForm(focusId);
                  notice.announce(`"${title}" was ${verb}.`);
                }}
                onDirtyChange={onDirtyChange}
                onAskRemove={askRemove}
                onRemove={(step) => removeStep(rd, step)}
                onReorder={(ids) => saveOrder(rd, phase, ids)}
                onReload={reload}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

interface PhaseProps {
  rd: RunbookDestination;
  phase: RunbookPhase;
  version: string;
  destinations: RunbookDestination[];
  can: RunbookAbilities;
  /** This destination's runbook is in edit mode, so its tools show. */
  editing: boolean;
  openForm: OpenForm;
  dirty: boolean;
  held: boolean;
  confirmingId: string | null;
  removing: boolean;
  onOpen: (form: OpenForm) => void;
  onCloseForm: (focusId: string) => void;
  onSaved: (title: string, verb: "added" | "saved", focusId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onAskRemove: (id: string | null) => void;
  onRemove: (step: RunbookStep) => void;
  onReorder: (ids: string[]) => void;
  onReload: () => void;
}

/**
 * One phase of one destination's runbook. Each phase is its own drag context: steps reorder
 * within it and never cross into another phase.
 */
function RunbookPhaseSection({
  rd,
  phase,
  version,
  destinations,
  can,
  editing: editMode,
  openForm,
  dirty,
  held,
  confirmingId,
  removing,
  onOpen,
  onCloseForm,
  onSaved,
  onDirtyChange,
  onAskRemove,
  onRemove,
  onReorder,
  onReload,
}: PhaseProps) {
  const sensors = useStepSensors();
  const listRef = useRef<HTMLUListElement>(null);
  // Over itself straight after pickup is where the drag starts ("Picked up" said it); once the
  // step has moved, over itself is a real slot: back where it began.
  const moved = useRef(false);
  const steps = rd.phases[phase];
  const ids = steps.map((s) => s.id);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const label = RUNBOOK_PHASE_LABEL[phase];
  const captionId = heldCaptionId(rd.id, phase);
  // Ad hoc steps always go to Deployment, so that is where adding happens.
  const addsHere = editMode && phase === "deployment" && can.add;
  const adding = addsHere && openForm?.kind === "add" && openForm.rdId === rd.id;
  const titleOf = (stepId: UniqueIdentifier) =>
    byId.get(`${stepId}`)?.title ?? "The step";

  /** The order if the active step were dropped over `overId` now. */
  const projected = (activeId: UniqueIdentifier, overId: UniqueIdentifier) =>
    arrayMove(ids, ids.indexOf(`${activeId}`), ids.indexOf(`${overId}`));

  // A pointer released away from this phase's list hits nothing, so the drop cancels rather
  // than landing on the nearest step.
  const collisionDetection: CollisionDetection = (args) => {
    const pointer = args.pointerCoordinates;
    const box = listRef.current?.getBoundingClientRect();
    if (pointer && box) {
      const inside =
        pointer.x >= box.left &&
        pointer.x <= box.right &&
        pointer.y >= box.top &&
        pointer.y <= box.bottom;
      if (!inside) return [];
    }
    return closestCenter(args);
  };

  function onDragEnd({ active, over }: DragEndEvent) {
    if (held || !over || over.id === active.id) return;
    onReorder(projected(active.id, over.id));
    // React moves the row's DOM node as the list re-sorts, which can drop focus; put it back on
    // the handle so a keyboard user carries on from the step they moved.
    requestAnimationFrame(() =>
      document.getElementById(handleId(`${active.id}`))?.focus(),
    );
  }

  // dnd-kit's defaults speak in positions; these name the neighbouring step instead.
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) => {
      if (!over) return undefined;
      if (over.id !== active.id) moved.current = true;
      else if (!moved.current) return undefined;
      const order = projected(active.id, over.id);
      const before = order[order.indexOf(`${active.id}`) - 1];
      return before
        ? `${titleOf(active.id)} moved after ${titleOf(before)}.`
        : `${titleOf(active.id)} moved to the top of ${label}.`;
    },
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} dropped.`
        : `${titleOf(active.id)} is back where it was.`,
    onDragCancel: ({ active }) => `${titleOf(active.id)} is back where it was.`,
  };

  const rows: ReactNode = ids.length > 0 && (
    <ul className="step-list" ref={listRef}>
      {steps.map((step) => {
        const editing = openForm?.kind === "edit" && openForm.id === step.id;
        return (
          <RunbookStepRow
            key={step.id}
            version={version}
            step={step}
            canRecord={can.record}
            canWriteNotes={can.notes}
            editMode={editMode}
            destinationLabel={destinationLabel(rd.destination)}
            reorderable={editMode && can.reorder}
            changeable={editMode && can.change(step) !== false}
            keepStep={can.change(step) === "pipeline"}
            meta={sourceLine(step)}
            removeQuestion={removeQuestion(step, rd.destination.name)}
            held={held}
            heldCaptionId={dirty ? captionId : undefined}
            expanded={editing}
            onEdit={() => onOpen(editing ? null : { kind: "edit", id: step.id })}
            confirming={confirmingId === step.id}
            removing={removing}
            onRemove={() => onAskRemove(step.id)}
            onConfirmRemove={() => onRemove(step)}
            onKeep={() => {
              onAskRemove(null);
              focusFirst([removeId(step.id)]);
            }}
          >
            {editing && (
              <div className="step-panel">
                <RunbookStepForm
                  // Keyed by the step alone: a refresh must not remount it and drop the draft.
                  // A change underneath is the server's to refuse (stale_row_version, Reload).
                  key={step.id}
                  version={version}
                  step={step}
                  pipelineOnly={can.change(step) === "pipeline"}
                  destinations={destinations}
                  onDone={() => onCloseForm(editId(step.id))}
                  onSaved={(title) => onSaved(title, "saved", editId(step.id))}
                  onReload={onReload}
                  onDirtyChange={onDirtyChange}
                />
              </div>
            )}
          </RunbookStepRow>
        );
      })}
    </ul>
  );

  return (
    <PhaseSection
      label={label}
      heldCaptionId={captionId}
      // Only a runbook in edit mode has held controls for the caption to explain.
      dirty={editMode && dirty}
      empty={ids.length === 0 && !adding}
      foot={
        addsHere && (
          <button
            type="button"
            id={addButtonId(rd.id)}
            className="btn btn-quiet btn-small"
            aria-expanded={adding}
            aria-disabled={held}
            aria-describedby={dirty ? captionId : undefined}
            data-held={dirty ? "edit" : undefined}
            onClick={() => {
              if (!held) onOpen(adding ? null : { kind: "add", rdId: rd.id });
            }}
          >
            Add step
          </button>
        )
      }
    >
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        accessibility={{
          announcements,
          screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
        }}
        onDragStart={() => {
          moved.current = false;
        }}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {rows}
        </SortableContext>
      </DndContext>
      {adding && (
        <div className="step-panel step-panel-add">
          <RunbookStepForm
            version={version}
            destinations={destinations}
            onDone={() => onCloseForm(addButtonId(rd.id))}
            onSaved={(title) => onSaved(title, "added", addButtonId(rd.id))}
            onDirtyChange={onDirtyChange}
          />
        </div>
      )}
    </PhaseSection>
  );
}

type StepRowProps = Omit<
  ComponentProps<typeof SortableStep>,
  "status" | "stamp" | "pill" | "actions" | "reserveActions" | "removable"
> & {
  version: string;
  step: RunbookStep;
  canRecord: boolean;
  canWriteNotes: boolean;
  /** The runbook is in edit mode: its rows show structure tools, not status actions. */
  editMode: boolean;
  /** The step can be edited but not removed. */
  keepStep: boolean;
  /** "Australia (AU)": names the destination in the pipeline link's accessible name. */
  destinationLabel: string;
};

/** A release step: the template row plus its status line, status pill and release-night actions. */
function RunbookStepRow({
  version,
  step,
  canRecord,
  canWriteNotes,
  editMode,
  keepStep,
  destinationLabel,
  children,
  ...row
}: StepRowProps) {
  const control = useStepStatusControl({
    version,
    step,
    canRecord,
    canWriteNotes,
    editing: editMode,
  });
  return (
    <SortableStep
      {...row}
      step={step}
      // Notes are read on the night by everyone who can see the release, behind an icon; an
      // Azure DevOps Deploy step's pipeline run is a click away beside them.
      titleExtra={
        step.notes_md.trim() || takesPipelineUrl(step) ? (
          <>
            {step.notes_md.trim() ? <StepNote step={step} /> : null}
            <PipelineLink step={step} destinationLabel={destinationLabel} />
          </>
        ) : null
      }
      status={control.status}
      stamp={control.stamp}
      pill={control.pill}
      actions={control.actions}
      // Every row that can have buttons holds their width, so the pills form one column.
      reserveActions={canRecord || canWriteNotes || editMode}
      // A step that has run is part of the night's record, so it stays.
      removable={!step.has_started && !keepStep}
      // Once finished, the row reads as its record; the instructions are a click away.
      foldInstructions={step.status === "done" || step.status === "skipped"}
    >
      {control.panel}
      {children}
    </SortableStep>
  );
}
