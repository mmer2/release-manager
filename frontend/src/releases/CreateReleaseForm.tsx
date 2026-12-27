import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { useComponents } from "../admin/components/api";
import { useSession } from "../auth/useSession";
import { useDestinations } from "../admin/destinations/api";
import { Field, SelectField } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { OWNER_MESSAGE, useCreateRelease, useOwnerCandidates, type Release } from "./api";
import { CreateDestinations, type DestinationErrors } from "./CreateDestinations";
import { FormPanel } from "./FormPanel";
import {
  fitScope,
  pendingScope,
  PendingComponents,
  type PendingComponent,
  type RowErrors,
} from "./PendingComponents";
import { isPartialDate, PARTIAL_DATE } from "./ReleaseDestinations";

const VERSION_HINT =
  "Letters, numbers, dots, dashes or underscores. It can't be changed later.";
const VERSION_MESSAGE = "Use 1–32 letters, numbers, dots, dashes or underscores.";
const BRANCH_HINT =
  "Optional. Releases look for PRs from this branch. Leave it empty to use the version.";
const DESTINATIONS_HINT = "Each gets its own runbook. Add a planned date if you know it.";

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** Problems the form finds before sending; each clears as its field is fixed. */
interface LocalErrors {
  versionBlank: boolean;
  ownerMissing: boolean;
  /** Ticked destinations whose date field holds a half-typed date. */
  partialDates: string[];
}

const NO_LOCAL_ERRORS: LocalErrors = {
  versionBlank: false,
  ownerMissing: false,
  partialDates: [],
};

interface Props {
  onCreated: (release: Release) => void;
  onCancel: () => void;
}

/**
 * The whole release in one request, in three panels: Details (version, branch, owner, summary),
 * Destinations (each with an optional planned date) and Components.
 */
export function CreateReleaseForm({ onCreated, onCancel }: Props) {
  const create = useCreateRelease();
  const { me } = useSession();
  const candidates = useOwnerCandidates();
  const destinationCatalogue = useDestinations();
  const componentCatalogue = useComponents();
  const [version, setVersion] = useState("");
  const [branch, setBranch] = useState("");
  // null until someone picks: then the signed-in user is the owner, once the list confirms it.
  const [ownerChoice, setOwnerChoice] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [releaseIds, setReleaseIds] = useState<string[]>([]);
  // Typed dates outlive an untick, so ticking again brings the date back.
  const [dates, setDates] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<PendingComponent[]>([]);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  // Ids in the order they were sent, so "destinations.<i>" and "components.<i>" errors find
  // their row: only ticked destinations are sent, so <i> is not the row's place on screen.
  const [sentDestinationIds, setSentDestinationIds] = useState<string[]>([]);
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [local, setLocal] = useState<LocalErrors>(NO_LOCAL_ERRORS);
  // Bumped on every refused submit so a repeat still re-renders and moves focus again.
  const [, setRefusedSubmits] = useState(0);
  // Set by a submit; cleared once focus has landed on the first thing to fix.
  const focusPending = useRef(false);

  const formRef = useRef<HTMLFormElement>(null);
  const versionRef = useRef<HTMLInputElement>(null);
  const branchRef = useRef<HTMLInputElement>(null);
  const ownerRef = useRef<HTMLSelectElement>(null);
  const ownerRetryRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const rowPrefix = useId();
  const ownerId = useId();

  // The form opens on demand, so the first field is where attention should land.
  useEffect(() => versionRef.current?.focus(), []);

  const people = candidates.data;
  // Only Admins and Release Admins can create, so the signed-in user is normally a candidate.
  const defaultOwner = me && people?.some((p) => p.id === me.id) ? me.id : "";
  const owner = ownerChoice ?? defaultOwner;

  const destinations = (destinationCatalogue.data ?? [])
    .filter((d) => d.is_active)
    .sort(byName);
  const components = componentCatalogue.data?.filter((c) => c.is_active).sort(byName);
  const ticked = destinations.filter((d) => releaseIds.includes(d.id));

  const failure = create.error instanceof ApiError ? create.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const errors = {
    version: local.versionBlank
      ? VERSION_MESSAGE
      : failure?.code === "version_taken"
        ? failure.message
        : fieldMessage("version"),
    branch: fieldMessage("branch"),
    // Derived, not stored: a submit while the list loads is answered once it preselects.
    owner: local.ownerMissing && !owner ? OWNER_MESSAGE : fieldMessage("owner_id"),
    summary: fieldMessage("summary_md"),
  };
  function destinationErrors(id: string): DestinationErrors {
    const index = sentDestinationIds.indexOf(id);
    const sent = (field: string) =>
      index < 0 ? undefined : fieldMessage(`destinations.${index}.${field}`);
    return {
      destination: sent("destination_id"),
      plannedOn: local.partialDates.includes(id) ? PARTIAL_DATE : sent("planned_on"),
    };
  }
  function rowErrors(componentId: string): RowErrors {
    const index = sentIds.indexOf(componentId);
    if (index < 0) return {};
    return {
      component: fieldMessage(`components.${index}.component_id`),
      destinations: fieldMessage(`components.${index}.destination_ids`),
    };
  }
  const destinationsInError = ticked.filter((d) => {
    const e = destinationErrors(d.id);
    return e.destination || e.plannedOn;
  });
  const rowsInError = rows.filter((r) => {
    const e = rowErrors(r.id);
    return e.component || e.destinations;
  });
  const hasFieldError =
    Object.values(errors).some(Boolean) ||
    destinationsInError.length > 0 ||
    rowsInError.length > 0;
  const formMessage = create.error && !hasFieldError ? errorMessage(create.error) : null;
  const refused =
    local.versionBlank || (local.ownerMissing && !owner) || local.partialDates.length > 0;

  /** A destination row's control, found in the page because rows come and go with ticks. */
  const destinationControl = (id: string, kind: "box" | "date") =>
    formRef.current?.querySelector<HTMLInputElement>(
      `[data-destination="${id}"] input[type="${kind === "box" ? "checkbox" : "date"}"]`,
    );

  // Lands on the first thing that needs fixing, in panel order (Details, Destinations,
  // Components). Runs after each render until it can, because a component row's boxes only
  // exist once the error has opened them.
  useEffect(() => {
    if (!focusPending.current || (!create.error && !refused)) return;
    let target: HTMLElement | null | undefined;
    if (errors.version) target = versionRef.current;
    else if (errors.branch) target = branchRef.current;
    else if (errors.owner) {
      // A list still loading leaves the select disabled; focus stays put until it can help.
      if (!people && !candidates.isError) {
        focusPending.current = false;
        return;
      }
      target = people ? ownerRef.current : ownerRetryRef.current;
    } else if (errors.summary) target = summaryRef.current;
    else if (destinationsInError.length > 0) {
      const first = destinationsInError[0];
      target = destinationControl(
        first.id,
        destinationErrors(first.id).destination ? "box" : "date",
      );
    } else if (rowsInError.length > 0) {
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

  function changeDate(id: string, value: string) {
    setDates((current) => ({ ...current, [id]: value }));
    if (local.partialDates.includes(id)) {
      setLocal((l) => ({ ...l, partialDates: l.partialDates.filter((x) => x !== id) }));
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    focusPending.current = true;
    const found: LocalErrors = {
      versionBlank: !version.trim(),
      ownerMissing: !owner,
      // A half-typed date reads as empty and would quietly go unsent.
      partialDates: ticked
        .filter((d) => isPartialDate(destinationControl(d.id, "date") ?? null))
        .map((d) => d.id),
    };
    setLocal(found);
    if (found.versionBlank || found.ownerMissing || found.partialDates.length > 0) {
      create.reset();
      setRefusedSubmits((n) => n + 1);
      return;
    }
    setSentDestinationIds(ticked.map((d) => d.id));
    setSentIds(rows.map((r) => r.id));
    create.mutate(
      {
        version: version.trim(),
        // Left out when blank: the server uses the version.
        branch: branch.trim() || undefined,
        summary_md: summary,
        owner_id: owner,
        destinations: ticked.map((d) =>
          dates[d.id]
            ? { destination_id: d.id, planned_on: dates[d.id] }
            : { destination_id: d.id },
        ),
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
      className="form create-release-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}

      <FormPanel title="Details">
        <div className="create-details">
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
              if (local.versionBlank && e.target.value.trim()) {
                setLocal((l) => ({ ...l, versionBlank: false }));
              }
            }}
            error={errors.version}
          />
          <Field
            label="Branch"
            name="branch"
            ref={branchRef}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            hint={BRANCH_HINT}
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            error={errors.branch}
          />
          {candidates.isError ? (
            <div className="field" role="group" aria-labelledby={`${ownerId}-label`}>
              <span id={`${ownerId}-label`} className="field-label">
                Release owner
              </span>
              <div role="alert" className="form-alert session-error">
                <p>{errorMessage(candidates.error)}</p>
                <button
                  type="button"
                  ref={ownerRetryRef}
                  aria-describedby={errors.owner ? `${ownerId}-error` : undefined}
                  className="btn btn-quiet"
                  onClick={() => void candidates.refetch()}
                >
                  Retry
                </button>
              </div>
              {errors.owner && (
                <p id={`${ownerId}-error`} className="field-error">
                  {errors.owner}
                </p>
              )}
            </div>
          ) : (
            <SelectField
              label="Release owner"
              name="owner_id"
              ref={ownerRef}
              value={people ? owner : ""}
              disabled={!people}
              aria-busy={!people || undefined}
              onChange={(e) => {
                setOwnerChoice(e.target.value);
                if (local.ownerMissing) setLocal((l) => ({ ...l, ownerMissing: false }));
              }}
              error={errors.owner}
            >
              {!people ? (
                <option value="">Loading people</option>
              ) : (
                <>
                  {!owner && (
                    <option value="" disabled>
                      Choose an owner
                    </option>
                  )}
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id === me?.id ? `${p.display_name} (you)` : p.display_name}
                    </option>
                  ))}
                </>
              )}
            </SelectField>
          )}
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
      </FormPanel>

      <FormPanel title="Destinations" hint={DESTINATIONS_HINT}>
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
          <CreateDestinations
            options={destinations}
            ticked={releaseIds}
            dates={dates}
            onTickedChange={changeReleaseDestinations}
            onDateChange={changeDate}
            errorsFor={destinationErrors}
          />
        )}
      </FormPanel>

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
