import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { useComponents } from "../admin/components/api";
import { useSession } from "../auth/useSession";
import { useDestinations } from "../admin/destinations/api";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { useCreateRelease, type Release } from "./api";
import { CheckGroup } from "./ComponentDestinations";
import {
  fitScope,
  pendingScope,
  PendingComponents,
  type PendingComponent,
  type RowErrors,
} from "./PendingComponents";

const VERSION_HINT =
  "Letters, numbers, dots, dashes or underscores. It can't be changed later.";
const VERSION_MESSAGE = "Use 1–32 letters, numbers, dots, dashes or underscores.";
const DESTINATIONS_HINT = "Each one gets its own runbook. You can add more later.";

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

interface Props {
  onCreated: (release: Release) => void;
  onCancel: () => void;
}

/** Version, branch, summary, destinations and components: the whole release in one request. */
export function CreateReleaseForm({ onCreated, onCancel }: Props) {
  const create = useCreateRelease();
  const { me } = useSession();
  const destinationCatalogue = useDestinations();
  const componentCatalogue = useComponents();
  const [version, setVersion] = useState("");
  const [branch, setBranch] = useState("");
  const [summary, setSummary] = useState("");
  const [releaseIds, setReleaseIds] = useState<string[]>([]);
  const [rows, setRows] = useState<PendingComponent[]>([]);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  // Component ids in the order they were sent, so "components.<i>" errors find their row.
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [versionBlank, setVersionBlank] = useState(false);
  // Bumped on every blank submit so a repeat still re-renders and moves focus back to Version.
  const [, setBlankSubmits] = useState(0);
  // Set by a submit; cleared once focus has landed on the first thing to fix.
  const focusPending = useRef(false);

  const formRef = useRef<HTMLFormElement>(null);
  const versionRef = useRef<HTMLInputElement>(null);
  const branchRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const destinationRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const rowPrefix = useId();

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => versionRef.current?.focus(), []);

  const destinations = (destinationCatalogue.data ?? [])
    .filter((d) => d.is_active)
    .sort(byName);
  const components = componentCatalogue.data?.filter((c) => c.is_active).sort(byName);
  const ticked = destinations.filter((d) => releaseIds.includes(d.id));

  const failure = create.error instanceof ApiError ? create.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const errors = {
    version: versionBlank
      ? VERSION_MESSAGE
      : failure?.code === "version_taken"
        ? failure.message
        : fieldMessage("version"),
    branch: fieldMessage("git_branch"),
    summary: fieldMessage("summary_md"),
    // Errors come per row (destinations.<i>.…); until rows show their own, the group shows the first.
    destinations: failure?.fields?.find((f) => f.field.startsWith("destinations."))
      ?.message,
  };
  function rowErrors(componentId: string): RowErrors {
    const index = sentIds.indexOf(componentId);
    if (index < 0) return {};
    return {
      component: fieldMessage(`components.${index}.component_id`),
      destinations: fieldMessage(`components.${index}.destination_ids`),
    };
  }
  const rowsInError = rows.filter((r) => {
    const e = rowErrors(r.id);
    return e.component || e.destinations;
  });
  const hasFieldError = Object.values(errors).some(Boolean) || rowsInError.length > 0;
  const formMessage = create.error && !hasFieldError ? errorMessage(create.error) : null;

  // Lands on the first thing that needs fixing, in reading order. Runs after each render
  // until it can, because a row's boxes only exist once the error has opened them.
  useEffect(() => {
    if (!focusPending.current || (!create.error && !versionBlank)) return;
    let target: HTMLElement | null | undefined;
    if (errors.version) target = versionRef.current;
    else if (errors.branch) target = branchRef.current;
    else if (errors.summary) target = summaryRef.current;
    else if (errors.destinations) target = destinationRef.current;
    else if (rowsInError.length > 0) {
      const row = rowsInError[0];
      const remove = document.getElementById(`${rowPrefix}-${row.id}-remove`);
      const firstBox = formRef.current?.querySelector<HTMLElement>(
        `[data-pending="${row.id}"] .check input`,
      );
      if (rowErrors(row.id).component) target = remove;
      else if (firstBox) target = firstBox;
      // The failed submit's onError is opening this row; its boxes arrive next render.
      else if (ticked.length > 0 && !openRows.has(row.id)) return;
      // No boxes to open (no release destinations): the error sits under the name, by Remove.
      else target = remove;
    } else target = alertRef.current;
    // Never leave focus pending: if the target is gone, the alert or Version takes it.
    target ??= alertRef.current ?? versionRef.current;
    if (!target) return;
    target.focus();
    focusPending.current = false;
  });

  function changeReleaseDestinations(next: string[]) {
    setReleaseIds(next);
    setRows((current) => current.map((row) => fitScope(row, next)));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    focusPending.current = true;
    if (!version.trim()) {
      create.reset();
      setVersionBlank(true);
      setBlankSubmits((n) => n + 1);
      return;
    }
    setVersionBlank(false);
    setSentIds(rows.map((r) => r.id));
    create.mutate(
      {
        version: version.trim(),
        git_branch: branch.trim(),
        summary_md: summary,
        // The signed-in user owns it until the owner select arrives; the form sits behind
        // RequireAuth, so me is always set here.
        owner_id: me?.id ?? "",
        destinations: ticked.map((d) => ({ destination_id: d.id })),
        components: rows.map((row) => ({ component_id: row.id, ...pendingScope(row) })),
      },
      {
        onSuccess: onCreated,
        onError: (error) => {
          // A row with a destination error opens so its boxes are in reach.
          if (!(error instanceof ApiError)) return;
          const failed = rows.filter((_, i) =>
            error.fields?.some((f) => f.field === `components.${i}.destination_ids`),
          );
          if (failed.length) {
            setOpenRows((current) => new Set([...current, ...failed.map((r) => r.id)]));
          }
        },
      },
    );
  }

  return (
    <form
      ref={formRef}
      aria-label="Create release"
      onSubmit={onSubmit}
      noValidate
      className="form inline-form release-form create-release-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <div className="form-grid">
        <Field
          label="Version"
          name="version"
          ref={versionRef}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={32}
          hint={VERSION_HINT}
          value={version}
          onChange={(e) => {
            setVersion(e.target.value);
            if (versionBlank && e.target.value.trim()) setVersionBlank(false);
          }}
          error={errors.version}
        />
        <Field
          label="Git branch"
          name="git_branch"
          ref={branchRef}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint="Optional."
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          error={errors.branch}
        />
      </div>
      <MarkdownField
        label="Summary"
        rows={5}
        value={summary}
        onChange={setSummary}
        hint="Optional. What this release is for, in a sentence or two."
        error={errors.summary}
        textareaRef={summaryRef}
      />

      {destinationCatalogue.isError ? (
        <div role="alert" className="form-alert session-error">
          <p>{errorMessage(destinationCatalogue.error)}</p>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => void destinationCatalogue.refetch()}
          >
            Retry
          </button>
        </div>
      ) : destinationCatalogue.isPending ? (
        <p className="pending-note" role="status">
          Loading destinations
        </p>
      ) : destinations.length === 0 ? (
        <p className="pending-note">
          No active destinations yet. You can add them to the release later.
        </p>
      ) : (
        <CheckGroup
          legend="Destinations"
          options={destinations.map((d) => ({
            id: d.id,
            label: `${d.name} (${d.code})`,
          }))}
          ticked={releaseIds}
          onChange={changeReleaseDestinations}
          hint={DESTINATIONS_HINT}
          error={errors.destinations}
          firstRef={destinationRef}
        />
      )}

      <PendingComponents
        catalogue={components}
        catalogueError={componentCatalogue.isError ? componentCatalogue.error : null}
        onRetry={() => void componentCatalogue.refetch()}
        releaseDestinations={ticked}
        rows={rows}
        onRowsChange={setRows}
        open={openRows}
        onOpenChange={setOpenRows}
        errorsFor={rowErrors}
        idPrefix={rowPrefix}
      />

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={create.isPending}
        >
          {create.isPending ? "Creating release" : "Create release"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
