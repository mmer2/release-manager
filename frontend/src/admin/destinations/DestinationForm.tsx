import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../../api/client";
import { Field } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { useCreateDestination, useUpdateDestination, type Destination } from "./api";

interface Props {
  /** Omit to add a new destination; pass one to edit it. */
  destination?: Destination;
  /** Called after a successful add, with the stored row. */
  onAdded?: (destination: Destination) => void;
  /** Close the panel (Cancel, a save, or Save with nothing changed). */
  onDone: () => void;
  /** Close the form and refetch, for when the row changed underneath the editor. */
  onReload?: () => void;
  /** Extra controls placed after Cancel, e.g. Archive. */
  extraActions?: ReactNode;
}

const CODE_HINT =
  "Used in runbook steps as {{destination.code}}, e.g. db_deploy-LIVE_EU.";

export function DestinationForm({
  destination,
  onAdded,
  onDone,
  onReload,
  extraActions,
}: Props) {
  const create = useCreateDestination();
  const update = useUpdateDestination();
  const mutation = destination ? update : create;
  const [name, setName] = useState(destination?.name ?? "");
  const [code, setCode] = useState(destination?.code ?? "");
  const alertRef = useRef<HTMLParagraphElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => nameRef.current?.focus(), []);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const nameError =
    failure?.code === "destination_name_taken" ? failure.message : fieldMessage("name");
  const codeError =
    failure?.code === "destination_code_taken" ? failure.message : fieldMessage("code");
  const formMessage =
    mutation.error && !nameError && !codeError ? errorMessage(mutation.error) : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    // The server upper-cases too; doing it here keeps the unchanged check honest.
    const next = { name: name.trim(), code: code.trim().toUpperCase() };
    const onError = () => queueMicrotask(() => alertRef.current?.focus());

    if (!destination) {
      create.mutate(next, { onSuccess: onAdded, onError });
      return;
    }
    const changed = {
      name: next.name !== destination.name ? next.name : undefined,
      code: next.code !== destination.code ? next.code : undefined,
    };
    if (Object.values(changed).every((v) => v === undefined)) {
      onDone();
      return;
    }
    update.mutate(
      { id: destination.id, row_version: destination.row_version, ...changed },
      { onSuccess: onDone, onError },
    );
  }

  return (
    <form
      aria-label={destination ? `Edit ${destination.name}` : "Add destination"}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form"
    >
      {formMessage && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {formMessage}
          </p>
          {failure?.code === "stale_row_version" && onReload && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      <div className="form-grid">
        <Field
          label="Name"
          name="name"
          required
          autoComplete="off"
          ref={nameRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={nameError}
        />
        <Field
          label="Code"
          name="code"
          required
          autoComplete="off"
          autoCapitalize="characters"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          hint={CODE_HINT}
          error={codeError}
        />
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={mutation.isPending}
        >
          {mutation.isPending ? "Saving" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
        {extraActions}
      </div>
    </form>
  );
}
