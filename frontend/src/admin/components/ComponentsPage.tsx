import { Fragment, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { errorMessage } from "../../app/format";
import { useComponents, useUpdateComponent, type CatalogueComponent } from "./api";
import { ComponentForm } from "./ComponentForm";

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
      <td className="cell-name">{component.name}</td>
      <td>{component.description}</td>
      <td>
        <span className={component.is_active ? "status" : "status status-off"}>
          {component.is_active ? "Active" : "Archived"}
        </span>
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
  const addButton = useRef<HTMLButtonElement>(null);

  const list = components.data ?? [];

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
            onDone={closeAdder}
            onAdded={(added) => {
              closeAdder();
              setNotice(`${added.name} was added.`);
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
        ) : (
          <table className="data-table">
            <caption className="sr-only">Components</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Description</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((component) => (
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
                      <td colSpan={4}>
                        <ComponentForm
                          // A refetch changes row_version; remount so the form starts from the new row.
                          key={`${component.id}-${component.row_version}`}
                          component={component}
                          onDone={() => closeEditor(component.id)}
                          onReload={reload}
                          extraActions={
                            <button
                              type="button"
                              className="btn btn-quiet"
                              aria-disabled={update.isPending}
                              onClick={() => toggleArchive(component)}
                            >
                              {component.is_active ? "Archive" : "Restore"}
                            </button>
                          }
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
