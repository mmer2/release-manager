import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ApiError } from "../../api/client";
import { errorMessage } from "../../app/format";
import {
  TEMPLATE_KEY,
  useDeleteStep,
  useMoveStep,
  useReorderSteps,
  useTemplateSteps,
  useTemplateWritePending,
  type Layout,
  type TemplatePhase,
  type TemplateStep,
} from "./api";
import { editId, handleId, removeId, SortableStep } from "./SortableStep";
import { PHASE_LABEL, StepForm } from "./StepForm";

type OpenForm =
  { kind: "add"; phase: TemplatePhase } | { kind: "edit"; id: string } | null;

const PHASES: TemplatePhase[] = ["pre_deployment", "post_deployment"];
const addButtonId = (phase: TemplatePhase) => `add-${phase}`;
const heldCaptionId = (phase: TemplatePhase) => `held-caption-${phase}`;
const HELD_REASON = "Save or cancel your changes first.";

// An empty phase still has to accept a drop, so each phase list is also a droppable container.
const CONTAINER_PREFIX = "phase:";
const containerId = (phase: TemplatePhase) => `${CONTAINER_PREFIX}${phase}`;
const phaseOfContainer = (id: UniqueIdentifier) =>
  `${id}`.startsWith(CONTAINER_PREFIX)
    ? (`${id}`.slice(CONTAINER_PREFIX.length) as TemplatePhase)
    : null;

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "To move a step, press Space or Enter, then use the Up and Down arrow keys; moving past the end of a phase carries it into the other phase. Press Space or Enter again to drop it, or Escape to put it back.",
};

/**
 * Whether a point lies over the two phase sections, headings and the gap between them included.
 * The panels themselves move under the pointer as a row crosses, so their own edges would turn a
 * drop near one into a cancel.
 */
function insideThePhases({ x, y }: { x: number; y: number }) {
  const area = document.querySelector(".phases");
  if (!area) return false;
  const r = area.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

const layoutOf = (steps: TemplateStep[]): Layout => ({
  pre_deployment: steps.filter((s) => s.phase === "pre_deployment").map((s) => s.id),
  post_deployment: steps.filter((s) => s.phase === "post_deployment").map((s) => s.id),
});

const sameOrder = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

interface Drag {
  /** Live arrangement while a drag is under way; the step crosses phases in it. */
  layout: Layout;
  /** Arrangement when the drag began, which the server still has. */
  start: Layout;
  origin: TemplatePhase;
  /** The step being carried; its handle keeps focus when the row remounts in the other list. */
  activeId: string;
}

interface PhaseSectionProps {
  phase: TemplatePhase;
  ids: string[];
  stepsById: Map<string, TemplateStep>;
  openForm: OpenForm;
  dirty: boolean;
  held: boolean;
  confirmingId: string | null;
  removing: boolean;
  onOpen: (form: OpenForm) => void;
  onCloseForm: (focusId: string) => void;
  onNotice: (text: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onAskRemove: (id: string | null) => void;
  onRemove: (step: TemplateStep) => void;
  onReload: () => void;
}

function PhaseSection({
  phase,
  ids,
  stepsById,
  openForm,
  dirty,
  held,
  confirmingId,
  removing,
  onOpen,
  onCloseForm,
  onNotice,
  onDirtyChange,
  onAskRemove,
  onRemove,
  onReload,
}: PhaseSectionProps) {
  const headingId = useId();
  const label = PHASE_LABEL[phase];
  const adding = openForm?.kind === "add" && openForm.phase === phase;
  // Only an empty phase needs to be a target in its own right; otherwise its steps are.
  const { setNodeRef } = useDroppable({
    id: containerId(phase),
    disabled: ids.length > 0,
  });

  return (
    <section className="phase" aria-labelledby={headingId}>
      <h2 id={headingId} className="phase-title">
        {label}
      </h2>
      <div className="panel phase-panel" ref={setNodeRef}>
        {/* Shown in both panels, so the reason sits where the user is looking; each panel's held
            controls point at their own copy. */}
        {dirty && (
          <p id={heldCaptionId(phase)} className="field-hint phase-held">
            {HELD_REASON}
          </p>
        )}
        {ids.length === 0 && !adding && (
          <p className="phase-empty">{`No ${label.toLowerCase()} steps yet.`}</p>
        )}
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {ids.length > 0 && (
            <ul className="step-list">
              {ids.map((id) => {
                const step = stepsById.get(id);
                if (!step) return null;
                const editing = openForm?.kind === "edit" && openForm.id === id;
                return (
                  <SortableStep
                    key={id}
                    step={step}
                    held={held}
                    heldCaptionId={dirty ? heldCaptionId(phase) : undefined}
                    expanded={editing}
                    onEdit={() => onOpen(editing ? null : { kind: "edit", id })}
                    confirming={confirmingId === id}
                    removing={removing}
                    onRemove={() => onAskRemove(id)}
                    onConfirmRemove={() => onRemove(step)}
                    onKeep={() => {
                      onAskRemove(null);
                      queueMicrotask(() =>
                        document.getElementById(removeId(id))?.focus(),
                      );
                    }}
                  >
                    {editing && (
                      <div className="step-panel">
                        <StepForm
                          // A refetch changes row_version; remount so the form starts from the new row.
                          key={`${step.id}-${step.row_version}`}
                          step={step}
                          phase={phase}
                          onDone={() => onCloseForm(editId(id))}
                          onSaved={(saved) => {
                            onCloseForm(editId(saved.id));
                            onNotice(`"${saved.title}" was saved.`);
                          }}
                          onReload={onReload}
                          onDirtyChange={onDirtyChange}
                        />
                      </div>
                    )}
                  </SortableStep>
                );
              })}
            </ul>
          )}
        </SortableContext>
        {adding && (
          <div className="step-panel step-panel-add">
            <StepForm
              phase={phase}
              onDone={() => onCloseForm(addButtonId(phase))}
              onAdded={(added) => {
                onCloseForm(addButtonId(phase));
                onNotice(`"${added.title}" was added.`);
              }}
              onDirtyChange={onDirtyChange}
            />
          </div>
        )}
        <div className="phase-foot">
          <button
            type="button"
            id={addButtonId(phase)}
            className="btn btn-quiet btn-small"
            aria-expanded={adding}
            aria-disabled={held}
            aria-describedby={dirty ? heldCaptionId(phase) : undefined}
            data-held={dirty ? "edit" : undefined}
            onClick={() => {
              if (!held) onOpen(adding ? null : { kind: "add", phase });
            }}
          >
            {`Add ${label.toLowerCase()} step`}
          </button>
        </div>
      </div>
    </section>
  );
}

export function TemplatePage() {
  const client = useQueryClient();
  const template = useTemplateSteps();
  const reorder = useReorderSteps();
  const move = useMoveStep();
  const remove = useDeleteStep();
  const writePending = useTemplateWritePending();
  const [openForm, setOpenForm] = useState<OpenForm>(null);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirmingId, setConfirmingIdRaw] = useState<string | null>(null);
  const setConfirmingId = (id: string | null) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).process?.stderr?.write(
      `APPDBG setConfirmingId(${id}) from ${new Error().stack?.split("\n")[2]?.trim()}\n`,
    );
    setConfirmingIdRaw(id);
  };
  const [drag, setDrag] = useState<Drag | null>(null);
  // Handlers and announcements run back to back inside one dnd-kit event, before React re-renders,
  // so they share the live drag through a ref.
  const dragRef = useRef<Drag | null>(null);
  const updateDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  // Crossing phases remounts the carried row in the other list, which drops focus to <body>.
  // Put it back on the handle; the keyboard sensor listens on the window, so the carry goes on.
  // Released one frame after a crossing, once the moved row has been laid out and measured.
  const justCrossed = useRef(false);
  useEffect(() => {
    if (!justCrossed.current) return;
    const frame = requestAnimationFrame(() => {
      justCrossed.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [drag]);

  useLayoutEffect(() => {
    if (!drag) return;
    const handle = document.getElementById(handleId(drag.activeId));
    if (handle && document.activeElement !== handle)
      handle.focus({ preventScroll: true });
  }, [drag]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const steps = template.data ?? [];
  const stepsById = new Map(steps.map((s) => [s.id, s]));
  const layout = drag?.layout ?? layoutOf(steps);
  const held = dirty || writePending;
  const writeError = reorder.error ?? move.error ?? remove.error;

  const onDirtyChange = useCallback((value: boolean) => setDirty(value), []);
  const titleOf = (id: UniqueIdentifier) => stepsById.get(`${id}`)?.title ?? "The step";

  // Clears a finished write's error. A pending one is left alone: resetting it in TanStack Query
  // detaches the observer, so its notice, focus handoff and error alert would never arrive.
  function resetWrites() {
    for (const m of [reorder, move, remove]) if (!m.isPending) m.reset();
  }

  function open(form: OpenForm) {
    setNotice("");
    setConfirmingId(null);
    resetWrites();
    setOpenForm(form);
  }

  // Hand focus back to the control that opened the panel once it closes.
  function closeForm(focusId: string) {
    setOpenForm(null);
    queueMicrotask(() => document.getElementById(focusId)?.focus());
  }

  function reload() {
    setOpenForm(null);
    setConfirmingId(null);
    resetWrites();
    void client.invalidateQueries({ queryKey: TEMPLATE_KEY });
  }

  function askRemove(id: string | null) {
    if (id) {
      setNotice("");
      resetWrites();
    }
    setConfirmingId(id);
  }

  function removeStep(step: TemplateStep) {
    if (writePending) return;
    const phaseIds = layout[step.phase];
    const next = phaseIds[phaseIds.indexOf(step.id) + 1];
    remove.mutate(
      { id: step.id, row_version: step.row_version },
      {
        onSuccess: () => {
          setConfirmingId(null);
          if (openForm?.kind === "edit" && openForm.id === step.id) setOpenForm(null);
          setNotice(`"${step.title}" was removed.`);
          queueMicrotask(() =>
            document
              .getElementById(next ? handleId(next) : addButtonId(step.phase))
              ?.focus(),
          );
        },
        onError: () => {
          setConfirmingId(null);
          // The strip held focus and is gone; hand it to the row's Remove, as Keep does.
          queueMicrotask(() => document.getElementById(removeId(step.id))?.focus());
        },
      },
    );
  }

  const containerOf = (current: Layout, id: UniqueIdentifier) =>
    phaseOfContainer(id) ?? PHASES.find((p) => current[p].includes(`${id}`)) ?? null;

  /** Where the active step would land if dropped now, by the live drag. */
  function projected(
    d: Drag,
    activeId: UniqueIdentifier,
    overId: UniqueIdentifier | null,
  ) {
    const phase = containerOf(d.layout, activeId);
    if (!phase) return null;
    let ids = d.layout[phase];
    // The same arrayMove verticalListSortingStrategy draws from, so the slot on screen, the slot
    // announced and the slot dropped into are one and the same.
    if (overId !== null && overId !== activeId && ids.includes(`${overId}`)) {
      ids = arrayMove(ids, ids.indexOf(`${activeId}`), ids.indexOf(`${overId}`));
    }
    return { phase, ids };
  }

  // Collide with steps, and with a phase only when it is empty, so a drop lands between steps.
  // A pointer released outside both phase panels hits nothing, so the drop cancels.
  const collisionDetection: CollisionDetection = (args) => {
    // Straight after a crossing, the step stays over itself: the slot it was inserted into.
    if (justCrossed.current) return [{ id: args.active.id }];
    const pointer = args.pointerCoordinates;
    if (pointer && !insideThePhases(pointer)) return [];
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => {
        const phase = phaseOfContainer(c.id);
        return !phase || (dragRef.current?.layout[phase].length ?? 0) === 0;
      }),
    });
  };

  function onDragStart({ active }: { active: { id: UniqueIdentifier } }) {
    const start = layoutOf(steps);
    const origin = containerOf(start, active.id);
    if (!origin) return;
    setNotice("");
    resetWrites();
    setConfirmingId(null);
    updateDrag({ layout: start, start, origin, activeId: `${active.id}` });
  }

  function onDragOver({ active, over }: DragOverEvent) {
    const d = dragRef.current;
    if (!d || !over) return;
    const from = containerOf(d.layout, active.id);
    const to = containerOf(d.layout, over.id);
    if (!from || !to) return;
    if (from === to) return;
    const target = d.layout[to].filter((id) => id !== active.id);
    // The step enters at the edge nearest where it came from: above the step it meets coming
    // down into Post-deployment, below it coming up into Pre-deployment.
    const index = phaseOfContainer(over.id)
      ? target.length
      : target.indexOf(`${over.id}`) + (from === "pre_deployment" ? 0 : 1);
    // Until the page has laid out the step in its new list, every rect is stale; colliding
    // against them would carry it straight back and forth between the phases.
    justCrossed.current = true;
    updateDrag({
      ...d,
      layout: {
        ...d.layout,
        [from]: d.layout[from].filter((id) => id !== active.id),
        [to]: [...target.slice(0, index), `${active.id}`, ...target.slice(index)],
      },
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const d = dragRef.current;
    // Clearing the drag puts every step back where the server has it.
    updateDrag(null);
    // Released over nothing: a cancel, not a move to the nearest phase.
    if (!d || held || !over) return;
    const result = projected(d, active.id, over?.id ?? null);
    if (!result) return;
    const { phase, ids } = result;
    const id = `${active.id}`;
    const finalLayout = { ...d.layout, [phase]: ids };

    if (phase === d.origin) {
      if (sameOrder(ids, d.start[phase])) return;
      reorder.mutate(
        { input: { phase, ids, expected_ids: d.start[phase] }, layout: finalLayout },
        { onSuccess: () => setNotice("Order saved.") },
      );
    } else {
      const step = stepsById.get(id);
      if (!step) return;
      move.mutate(
        { step, target: phase, ids, before: d.start[phase], layout: finalLayout },
        { onSuccess: () => setNotice(`"${step.title}" moved to ${PHASE_LABEL[phase]}.`) },
      );
    }
    // React moves the row's DOM node when the list re-sorts, which can drop focus; put it back on
    // the handle so the keyboard user can carry on from the step they moved.
    requestAnimationFrame(() => document.getElementById(handleId(id))?.focus());
  }

  // dnd-kit's defaults speak in positions; these name the neighbouring step instead.
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) => {
      const d = dragRef.current;
      if (!d || !over) return undefined;
      // Over itself before anything has moved is where the drag starts; "Picked up" said it.
      // After a crossing, over itself is a real slot: the one the step was inserted into.
      if (over.id === active.id && d.layout === d.start) return undefined;
      const result = projected(d, active.id, over.id);
      if (!result) return undefined;
      const { phase, ids } = result;
      const before = ids[ids.indexOf(`${active.id}`) - 1];
      const label = PHASE_LABEL[phase];
      if (!before) return `${titleOf(active.id)} moved to the top of ${label}.`;
      return phase === d.origin
        ? `${titleOf(active.id)} moved after ${titleOf(before)}.`
        : `${titleOf(active.id)} moved to ${label}, after ${titleOf(before)}.`;
    },
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} dropped.`
        : `${titleOf(active.id)} is back where it was.`,
    onDragCancel: ({ active }) => `${titleOf(active.id)} is back where it was.`,
  };

  const sectionProps = {
    stepsById,
    openForm,
    dirty,
    held,
    confirmingId,
    removing: remove.isPending,
    onOpen: open,
    onCloseForm: closeForm,
    onNotice: setNotice,
    onDirtyChange,
    onAskRemove: askRemove,
    onRemove: removeStep,
    onReload: reload,
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Runbook template</h1>
          <p className="page-lede">
            The steps every release shares, in the order they run. Changes apply to
            releases created afterwards.
          </p>
        </div>
      </div>

      <p role="status" className="notice">
        {notice}
      </p>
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

      {template.isError ? (
        <div role="alert" className="form-alert session-error">
          <p>{errorMessage(template.error)}</p>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => void template.refetch()}
          >
            Retry
          </button>
        </div>
      ) : template.isPending ? (
        <p className="status-note" role="status">
          Loading the template
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          accessibility={{
            announcements,
            screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
          }}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => updateDrag(null)}
        >
          <div className="phases">
            {PHASES.map((phase) => (
              <PhaseSection
                key={phase}
                phase={phase}
                ids={layout[phase]}
                {...sectionProps}
              />
            ))}
          </div>
        </DndContext>
      )}
    </>
  );
}
