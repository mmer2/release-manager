import { useCallback, useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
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
  useReorderSteps,
  useTemplateSteps,
  useTemplateWritePending,
  type TemplatePhase,
  type TemplateStep,
} from "./api";
import { editId, handleId, SortableStep } from "./SortableStep";
import { PHASE_LABEL, RemoveStepGroup, StepForm } from "./StepForm";

type OpenForm =
  { kind: "add"; phase: TemplatePhase } | { kind: "edit"; id: string } | null;

const addButtonId = (phase: TemplatePhase) => `add-${phase}`;

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "To reorder, press Space or Enter, then use the Up and Down arrow keys. Press Space or Enter again to drop the step, or Escape to put it back. Steps stay in their phase.",
};

/** Announcements that name the steps around the moved one; dnd-kit's defaults speak in positions. */
function announcementsFor(
  phaseSteps: TemplateStep[],
  phase: TemplatePhase,
): Announcements {
  const titleOf = (id: UniqueIdentifier) =>
    phaseSteps.find((s) => s.id === id)?.title ?? "The step";
  const placement = (activeId: UniqueIdentifier, overId: UniqueIdentifier) => {
    const ids = phaseSteps.map((s) => s.id);
    const projected = arrayMove(
      ids,
      ids.indexOf(`${activeId}`),
      ids.indexOf(`${overId}`),
    );
    const before = projected[projected.indexOf(`${activeId}`) - 1];
    return before
      ? `${titleOf(activeId)} moved after ${titleOf(before)}.`
      : `${titleOf(activeId)} moved to the top of ${PHASE_LABEL[phase]}.`;
  };
  return {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) => {
      // Over itself is where a drag starts; "Picked up" already said everything.
      if (!over || over.id === active.id) return undefined;
      return placement(active.id, over.id);
    },
    onDragEnd: ({ active }) => `${titleOf(active.id)} dropped.`,
    onDragCancel: ({ active }) => `${titleOf(active.id)} is back where it was.`,
  };
}

interface PhaseSectionProps {
  phase: TemplatePhase;
  steps: TemplateStep[];
  allSteps: TemplateStep[];
  openForm: OpenForm;
  dirty: boolean;
  held: boolean;
  onOpen: (form: OpenForm) => void;
  onCloseForm: (focusId: string) => void;
  onNotice: (text: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onReorder: (
    phase: TemplatePhase,
    movedId: string,
    ids: string[],
    expected: string[],
  ) => void;
  onReload: () => void;
}

function PhaseSection({
  phase,
  steps,
  allSteps,
  openForm,
  dirty,
  held,
  onOpen,
  onCloseForm,
  onNotice,
  onDirtyChange,
  onReorder,
  onReload,
}: PhaseSectionProps) {
  const headingId = useId();
  const captionId = useId();
  const label = PHASE_LABEL[phase];
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const adding = openForm?.kind === "add" && openForm.phase === phase;
  const writePending = useTemplateWritePending();

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const expected = steps.map((s) => s.id);
    const ids = arrayMove(
      expected,
      expected.indexOf(`${active.id}`),
      expected.indexOf(`${over.id}`),
    );
    onReorder(phase, `${active.id}`, ids, expected);
  }

  return (
    <section className="phase" aria-labelledby={headingId}>
      <h2 id={headingId} className="phase-title">
        {label}
      </h2>
      <div className="panel phase-panel">
        {dirty && (
          <p id={captionId} className="field-hint phase-held">
            Save or cancel your changes first.
          </p>
        )}
        {steps.length === 0 ? (
          !adding && (
            <p className="phase-empty">{`No ${label.toLowerCase()} steps yet.`}</p>
          )
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            accessibility={{
              announcements: announcementsFor(steps, phase),
              screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
            }}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={steps.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <ul className="step-list">
                {steps.map((step) => {
                  const editing = openForm?.kind === "edit" && openForm.id === step.id;
                  return (
                    <SortableStep
                      key={step.id}
                      step={step}
                      held={held}
                      heldCaptionId={dirty ? captionId : undefined}
                      expanded={editing}
                      onEdit={() =>
                        onOpen(editing ? null : { kind: "edit", id: step.id })
                      }
                    >
                      {editing && (
                        <div className="step-panel">
                          <StepForm
                            // A refetch changes row_version; remount so the form starts from the new row.
                            key={`${step.id}-${step.row_version}`}
                            step={step}
                            phase={step.phase}
                            steps={allSteps}
                            onDone={() => onCloseForm(editId(step.id))}
                            onSaved={(saved) => {
                              onCloseForm(editId(saved.id));
                              onNotice(`"${saved.title}" was saved.`);
                            }}
                            onReload={onReload}
                            onDirtyChange={onDirtyChange}
                          />
                          <RemoveStepGroup
                            step={step}
                            dirty={dirty}
                            busy={writePending}
                            onReload={onReload}
                            onRemoved={() => {
                              onCloseForm(addButtonId(step.phase));
                              onNotice(`"${step.title}" was removed.`);
                            }}
                          />
                        </div>
                      )}
                    </SortableStep>
                  );
                })}
              </ul>
            </SortableContext>
          </DndContext>
        )}
        {adding && (
          <div className="step-panel step-panel-add">
            <StepForm
              phase={phase}
              steps={allSteps}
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
            onClick={() => onOpen(adding ? null : { kind: "add", phase })}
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
  const writePending = useTemplateWritePending();
  const [openForm, setOpenForm] = useState<OpenForm>(null);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);

  const steps = template.data ?? [];
  const pre = steps.filter((s) => s.phase === "pre_deployment");
  const post = steps.filter((s) => s.phase === "post_deployment");
  const held = dirty || writePending;

  const onDirtyChange = useCallback((value: boolean) => setDirty(value), []);

  function open(form: OpenForm) {
    setNotice("");
    reorder.reset();
    setOpenForm(form);
  }

  // Hand focus back to the control that opened the panel once it closes.
  function closeForm(focusId: string) {
    setOpenForm(null);
    queueMicrotask(() => document.getElementById(focusId)?.focus());
  }

  function reload() {
    setOpenForm(null);
    reorder.reset();
    void client.invalidateQueries({ queryKey: TEMPLATE_KEY });
  }

  function onReorder(
    phase: TemplatePhase,
    movedId: string,
    ids: string[],
    expected: string[],
  ) {
    if (held) return;
    setNotice("");
    reorder.mutate(
      { phase, ids, expected_ids: expected },
      { onSuccess: () => setNotice("Order saved.") },
    );
    // React moves the row's DOM node when the list re-sorts, which can drop focus; put it back on
    // the handle so the keyboard user can carry on from the step they moved.
    requestAnimationFrame(() => document.getElementById(handleId(movedId))?.focus());
  }

  const sectionProps = {
    allSteps: steps,
    openForm,
    dirty,
    held,
    onOpen: open,
    onCloseForm: closeForm,
    onNotice: setNotice,
    onDirtyChange,
    onReorder,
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
      {reorder.error && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(reorder.error)}</p>
          {reorder.error instanceof ApiError &&
            reorder.error.code === "stale_row_version" && (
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
        <div className="phases">
          <PhaseSection phase="pre_deployment" steps={pre} {...sectionProps} />
          <DeploymentMarker />
          <PhaseSection phase="post_deployment" steps={post} {...sectionProps} />
        </div>
      )}
    </>
  );
}

/** Where component and one-off steps fall in a release's runbook; nothing here is editable. */
function DeploymentMarker() {
  const headingId = useId();
  return (
    <section className="phase phase-deployment" aria-labelledby={headingId}>
      <h2 id={headingId} className="phase-title">
        Deployment
      </h2>
      <p className="phase-slot">
        Component deploy steps and one-off steps go here, in each release&apos;s runbook.
      </p>
    </section>
  );
}
