import { Fragment, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { Field } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { StatusPill } from "../../app/StatusPill";
import { ArchiveGroup } from "../ArchiveGroup";
import {
  DEPLOYMENT_METHOD_LABELS,
  useComponents,
  useUpdateComponent,
  type CatalogueComponent,
} from "./api";
import { ComponentForm } from "./ComponentForm";

/** Distinct team names for suggestions; the first spelling seen wins, as the server keeps one. */
export function teamNames(components: CatalogueComponent[]): string[] {
  const byKey = new Map<string, string>();
  for (const { team } of components) {
    if (team && !byKey.has(team.toLowerCase())) byKey.set(team.toLowerCase(), team);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** Case-insensitive substring match on the two fields people recognise a component by. */
function matchesSearch(component: CatalogueComponent, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    component.name.toLowerCase().includes(q) ||
    component.description.toLowerCase().includes(q)
  );
}

function ComponentRow({
  component,
  expanded,
  onEdit,
}: {
  component: CatalogueComponent;
  expanded: boolean;
  onEdit: () => void;
}) {
  return (
    <tr className={component.is_active ? undefined : "row-inactive"}>
      <td className="cell-name">
        {component.name}
        {component.github_repo && (
          <span className="cell-caption">{component.github_repo}</span>
        )}
      </td>
      <td className={component.deployment_method ? undefined : "cell-unset"}>
        {component.deployment_method
          ? DEPLOYMENT_METHOD_LABELS[component.deployment_method]
          : "Not set"}
      </td>
      <td
        className={
          component.deployment_order === null ? "cell-order cell-unset" : "cell-order"
        }
      >
        {component.deployment_order ?? "Not set"}
      </td>
      <td className={component.team ? undefined : "cell-unset"}>
        {component.team || "Not set"}
      </td>
      <td>
        <StatusPill tone={component.is_active ? "success" : "quiet"}>
          {component.is_active ? "Active" : "Archived"}
        </StatusPill>
      </td>
      <td className="cell-actions">
        <button
          type="button"
          id={`edit-${component.id}`}
          className="btn btn-quiet btn-small"
          aria-expanded={expanded}
          onClick={onEdit}
        >
          Edit
        </button>
      </td>
    </tr>
  );
}

export function ComponentsPage() {
  const client = useQueryClient();
  const components = useComponents();
  const update = useUpdateComponent();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [query, setQuery] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const list = components.data ?? [];
  const teams = teamNames(list);
  const searching = query.trim() !== "";
  // Client-side: the whole catalogue is already loaded.
  const shown = list.filter((c) => matchesSearch(c, query));

  // A panel for a row the search hides would keep stale form state and reappear on clear.
  function changeQuery(next: string) {
    setQuery(next);
    const open = list.find((c) => c.id === openId);
    if (open && !matchesSearch(open, next)) setOpenId(null);
  }

  function clearSearch() {
    changeQuery("");
    searchInput.current?.focus();
  }

  // Hand focus back to the control that opened the panel once it closes.
  function closeEditor(id: string) {
    setOpenId(null);
    queueMicrotask(() => document.getElementById(`edit-${id}`)?.focus());
  }

  function closeAdder() {
    setCreating(false);
    queueMicrotask(() => addButton.current?.focus());
  }

  function toggleArchive(component: CatalogueComponent) {
    if (update.isPending) return;
    setNotice("");
    update.mutate(
      {
        id: component.id,
        row_version: component.row_version,
        is_active: !component.is_active,
      },
      {
        onSuccess: () => {
          setNotice(
            `${component.name} was ${component.is_active ? "archived" : "restored"}.`,
          );
          closeEditor(component.id);
        },
        // A stale row_version never fixes itself: refetch so the next attempt carries the new one.
        onError: () => void client.invalidateQueries({ queryKey: ["components"] }),
      },
    );
  }

  function reload() {
    setOpenId(null);
    update.reset();
    void client.invalidateQueries({ queryKey: ["components"] });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Components</h1>
          <p className="page-lede">
            The services and apps a release can ship. Archived components stay listed but
            can&apos;t be added to new releases.
          </p>
        </div>
        <button
          type="button"
          ref={addButton}
          className="btn btn-primary"
          aria-expanded={creating}
          onClick={() => {
            setNotice("");
            setCreating((v) => !v);
          }}
        >
          Add component
        </button>
      </div>

      {creating && (
        <section className="panel inline-panel" aria-label="New component">
          <ComponentForm
            teams={teams}
            onDone={closeAdder}
            onAdded={(added, note) => {
              closeAdder();
              setNotice(`${added.name} was added.${note}`);
            }}
          />
        </section>
      )}

      <p role="status" className="notice">
        {notice}
      </p>
      {update.error && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(update.error)}</p>
          {update.error instanceof ApiError &&
            update.error.code === "stale_row_version" && (
              <button type="button" className="btn btn-quiet" onClick={reload}>
                Reload
              </button>
            )}
        </div>
      )}

      {list.length > 0 && (
        <form
          role="search"
          className="filters users-search"
          aria-label="Components"
          onSubmit={(e) => e.preventDefault()}
        >
          <Field
            ref={searchInput}
            label="Search components"
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                changeQuery("");
              }
            }}
          />
          <p className="search-count" aria-live="polite">
            {searching && components.data
              ? `Showing ${shown.length} of ${list.length} components`
              : ""}
          </p>
        </form>
      )}

      <section className="panel table-panel" aria-busy={components.isPending}>
        {components.isError ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(components.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void components.refetch()}
            >
              Retry
            </button>
          </div>
        ) : components.isPending ? (
          <p className="status-note" role="status">
            Loading components
          </p>
        ) : list.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No components yet.</p>
            <p className="book-empty-hint">
              Add the services and apps your releases deploy.
            </p>
          </div>
        ) : searching && shown.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No components match “{query.trim()}”</p>
            <p className="book-empty-hint">
              Search looks at component names and descriptions, including archived
              components.
            </p>
            <button
              type="button"
              className="btn btn-quiet empty-action"
              onClick={clearSearch}
            >
              Clear search
            </button>
          </div>
        ) : (
          <table className="data-table">
            <caption className="sr-only">Components</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Deployment method</th>
                <th scope="col" className="col-order">
                  Deployment order
                </th>
                <th scope="col">Team</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((component) => (
                <Fragment key={component.id}>
                  <ComponentRow
                    component={component}
                    expanded={openId === component.id}
                    onEdit={() => {
                      update.reset();
                      setNotice("");
                      setOpenId(openId === component.id ? null : component.id);
                    }}
                  />
                  {openId === component.id && (
                    <tr className="row-panel">
                      <td colSpan={6}>
                        <ComponentForm
                          // A refetch changes row_version; remount so the form starts from the new row.
                          key={`${component.id}-${component.row_version}`}
                          component={component}
                          teams={teams}
                          onSaved={(saved, note) => {
                            if (note) setNotice(`${saved.name} was saved.${note}`);
                          }}
                          onDone={() => closeEditor(component.id)}
                          onReload={reload}
                          onDirtyChange={setDirty}
                        />
                        <ArchiveGroup
                          name={component.name}
                          isActive={component.is_active}
                          busy={update.isPending}
                          dirty={dirty}
                          onToggle={() => toggleArchive(component)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
