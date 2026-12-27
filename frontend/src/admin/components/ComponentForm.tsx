import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../../api/client";
import { Field, SelectField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import {
  DEPLOYMENT_METHOD_LABELS,
  DEPLOYMENT_METHODS,
  useCreateComponent,
  useUpdateComponent,
  type CatalogueComponent,
  type DeploymentMethod,
} from "./api";
import { DEPLOYMENT_ORDER_MESSAGE, parseDeploymentOrder } from "./deploymentOrder";

/** The Team select's value for "New team…"; "" is No team and any other value is a team name. */
const NEW_TEAM = "__new_team__";

/**
 * The server stores the spelling other components already use, so a typed team can come back
 * re-cased; say so rather than let the save look ignored. Empty when nothing changed.
 */
export function teamNote(sent: string | undefined, saved: string): string {
  if (!sent || sent === saved) return "";
  return ` Its team is “${saved}”, the spelling other components already use.`;
}

interface Props {
  /** Omit to add a new component; pass one to edit it. */
  component?: CatalogueComponent;
  /** Called after a successful add, with the stored row and any teamNote. */
  onAdded?: (component: CatalogueComponent, note: string) => void;
  /** Called after a successful edit, with the stored row and any teamNote. */
  onSaved?: (component: CatalogueComponent, note: string) => void;
  /** Close the panel (Cancel, a save, or Save with nothing changed). */
  onDone: () => void;
  /** Close the form and refetch, for when the row changed underneath the editor. */
  onReload?: () => void;
  /** Reports whether the form differs from the saved row. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Team names already in use, offered as suggestions. */
  teams: string[];
}

export function ComponentForm({
  component,
  onAdded,
  onSaved,
  onDone,
  onReload,
  onDirtyChange,
  teams,
}: Props) {
  const create = useCreateComponent();
  const update = useUpdateComponent();
  const mutation = component ? update : create;
  const [name, setName] = useState(component?.name ?? "");
  const [description, setDescription] = useState(component?.description ?? "");
  // "" is the placeholder: legacy rows can have no method, and the field is only sent once chosen.
  const [method, setMethod] = useState<DeploymentMethod | "">(
    component?.deployment_method ?? "",
  );
  const [methodError, setMethodError] = useState<string>();
  const [orderText, setOrderText] = useState(
    component?.deployment_order?.toString() ?? "",
  );
  const [orderInvalid, setOrderInvalid] = useState(false);
  const order = parseDeploymentOrder(orderText);
  const [githubRepo, setGithubRepo] = useState(component?.github_repo ?? "");
  const [teamChoice, setTeamChoice] = useState(component?.team ?? "");
  const [newTeam, setNewTeam] = useState("");
  const [newTeamError, setNewTeamError] = useState<string>();
  const newTeamRef = useRef<HTMLInputElement>(null);
  const creatingTeam = teamChoice === NEW_TEAM;
  const team = creatingTeam ? newTeam.trim() : teamChoice;
  // A stored team always stays selectable, even if the loaded list no longer has it.
  const teamOptions =
    component?.team && !teams.includes(component.team)
      ? [...teams, component.team].sort((a, b) => a.localeCompare(b))
      : teams;
  const alertRef = useRef<HTMLParagraphElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => nameRef.current?.focus(), []);
  // Choosing "New team…" reveals the name box; typing there is the next thing to do.
  useEffect(() => {
    if (creatingTeam) newTeamRef.current?.focus();
  }, [creatingTeam]);

  const dirty =
    !!component &&
    (name.trim() !== component.name ||
      description.trim() !== component.description ||
      method !== (component.deployment_method ?? "") ||
      order !== component.deployment_order ||
      githubRepo.trim() !== component.github_repo ||
      team !== component.team);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const nameError =
    failure?.code === "component_name_taken" ? failure.message : fieldMessage("name");
  const descriptionError = fieldMessage("description");
  const deploymentError = methodError ?? fieldMessage("deployment_method");
  const teamError = newTeamError ?? fieldMessage("team");
  const repoError = fieldMessage("github_repo");
  const orderError = orderInvalid
    ? DEPLOYMENT_ORDER_MESSAGE
    : fieldMessage("deployment_order");
  const formMessage =
    mutation.error &&
    !nameError &&
    !descriptionError &&
    !deploymentError &&
    !teamError &&
    !repoError &&
    !orderError
      ? errorMessage(mutation.error)
      : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const next = {
      name: name.trim(),
      description: description.trim(),
      team,
    };
    const onError = () => queueMicrotask(() => alertRef.current?.focus());

    const missingTeam = creatingTeam && !team;
    if (missingTeam) setNewTeamError("Enter a team name.");
    if (order === undefined) setOrderInvalid(true);
    if (!component) {
      if (!method) setMethodError("Choose a deployment method.");
      if (!method || missingTeam || order === undefined) return;
      create.mutate(
        {
          ...next,
          github_repo: githubRepo.trim(),
          deployment_method: method,
          deployment_order: order,
        },
        {
          onSuccess: (added) => onAdded?.(added, teamNote(next.team, added.team)),
          onError,
        },
      );
      return;
    }
    if (missingTeam || order === undefined) return;
    const changed = {
      name: next.name !== component.name ? next.name : undefined,
      description:
        next.description !== component.description ? next.description : undefined,
      deployment_method:
        method && method !== component.deployment_method ? method : undefined,
      // null is sent: it takes the number away.
      deployment_order: order !== component.deployment_order ? order : undefined,
      team: next.team !== component.team ? next.team : undefined,
      github_repo:
        githubRepo.trim() !== component.github_repo ? githubRepo.trim() : undefined,
    };
    if (Object.values(changed).every((v) => v === undefined)) {
      onDone();
      return;
    }
    update.mutate(
      { id: component.id, row_version: component.row_version, ...changed },
      {
        onSuccess: (saved) => {
          onSaved?.(saved, teamNote(changed.team, saved.team));
          onDone();
        },
        onError,
      },
    );
  }

  return (
    <form
      aria-label={component ? `Edit ${component.name}` : "Add component"}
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
          label="Description"
          name="description"
          autoComplete="off"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={descriptionError}
        />
        <SelectField
          label="Deployment method"
          name="deployment_method"
          required={!component}
          value={method}
          onChange={(e) => {
            setMethod(e.target.value as DeploymentMethod | "");
            setMethodError(undefined);
          }}
          error={deploymentError}
        >
          <option value="" disabled>
            Choose a method
          </option>
          {DEPLOYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {DEPLOYMENT_METHOD_LABELS[m]}
            </option>
          ))}
        </SelectField>
        <Field
          label="Deployment order"
          name="deployment_order"
          inputMode="numeric"
          autoComplete="off"
          hint="Lower numbers deploy first. Leave empty for no set order."
          value={orderText}
          onChange={(e) => {
            setOrderText(e.target.value);
            setOrderInvalid(false);
          }}
          error={orderError}
        />
        {/* One grid cell, so the new-name box always sits directly under Team. */}
        <div className="field-stack">
          <SelectField
            label="Team"
            name="team"
            value={teamChoice}
            onChange={(e) => {
              setTeamChoice(e.target.value);
              setNewTeam("");
              setNewTeamError(undefined);
            }}
            error={creatingTeam ? undefined : teamError}
          >
            <option value="">No team</option>
            {teamOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            <option value={NEW_TEAM}>New team…</option>
          </SelectField>
          {creatingTeam && (
            <Field
              label="New team name"
              name="new_team"
              autoComplete="off"
              ref={newTeamRef}
              hint="Creates a team other components can use."
              value={newTeam}
              onChange={(e) => {
                setNewTeam(e.target.value);
                setNewTeamError(undefined);
              }}
              error={teamError}
            />
          )}
        </div>
        <Field
          label="GitHub repository"
          name="github_repo"
          autoComplete="off"
          spellCheck={false}
          hint="Like example-org/example-repo. Releases with this component look here for their PRs."
          value={githubRepo}
          onChange={(e) => setGithubRepo(e.target.value)}
          error={repoError}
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
      </div>
    </form>
  );
}
