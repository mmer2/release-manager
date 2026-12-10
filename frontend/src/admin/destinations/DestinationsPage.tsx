import { Fragment, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { errorMessage } from "../../app/format";
import { StatusPill } from "../../app/StatusPill";
import { ArchiveGroup } from "../ArchiveGroup";
import { useDestinations, useUpdateDestination, type Destination } from "./api";
import { DestinationForm } from "./DestinationForm";

function DestinationRow({
  destination,
  expanded,
  onEdit,
}: {
  destination: Destination;
  expanded: boolean;
  onEdit: () => void;
}) {
  return (
    <tr className={destination.is_active ? undefined : "row-inactive"}>
      <th scope="row" className="cell-name">
        {destination.name}
      </th>
      <td>{destination.code}</td>
      <td>
        <StatusPill tone={destination.is_active ? "success" : "quiet"}>
          {destination.is_active ? "Active" : "Archived"}
        </StatusPill>
      </td>
      <td className="cell-actions">
        <button
          type="button"
          id={`edit-${destination.id}`}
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

export function DestinationsPage() {
  const client = useQueryClient();
  const destinations = useDestinations();
  const update = useUpdateDestination();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);

  // The server returns destinations alphabetically.
  const list = destinations.data ?? [];

  // Hand focus back to the control that opened the panel once it closes.
  function closeEditor(id: string) {
    setOpenId(null);
    queueMicrotask(() => document.getElementById(`edit-${id}`)?.focus());
  }

  function closeAdder() {
    setCreating(false);
    queueMicrotask(() => addButton.current?.focus());
  }

  function toggleArchive(destination: Destination) {
    if (update.isPending) return;
    setNotice("");
    update.mutate(
      {
        id: destination.id,
        row_version: destination.row_version,
        is_active: !destination.is_active,
      },
      {
        onSuccess: () => {
          setNotice(
            `${destination.name} was ${destination.is_active ? "archived" : "restored"}.`,
          );
          closeEditor(destination.id);
        },
        // A stale row_version never fixes itself: refetch so the next attempt carries the new one.
        onError: () => void client.invalidateQueries({ queryKey: ["destinations"] }),
      },
    );
  }

  function reload() {
    setOpenId(null);
    update.reset();
    void client.invalidateQueries({ queryKey: ["destinations"] });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Destinations</h1>
          <p className="page-lede">
            Where releases deploy. Archived destinations stay listed but can&apos;t be
            picked for new releases.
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
          Add destination
        </button>
      </div>

      {creating && (
        <section className="panel inline-panel" aria-label="New destination">
          <DestinationForm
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

      <section className="panel table-panel" aria-busy={destinations.isPending}>
        {destinations.isError ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(destinations.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void destinations.refetch()}
            >
              Retry
            </button>
          </div>
        ) : destinations.isPending ? (
          <p className="status-note" role="status">
            Loading destinations
          </p>
        ) : list.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No destinations yet.</p>
            <p className="book-empty-hint">
              Add the regions or environments releases go to.
            </p>
          </div>
        ) : (
          <table className="data-table">
            <caption className="sr-only">Destinations</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Code</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((destination) => (
                <Fragment key={destination.id}>
                  <DestinationRow
                    destination={destination}
                    expanded={openId === destination.id}
                    onEdit={() => {
                      update.reset();
                      setNotice("");
                      setOpenId(openId === destination.id ? null : destination.id);
                    }}
                  />
                  {openId === destination.id && (
                    <tr className="row-panel">
                      <td colSpan={4}>
                        <DestinationForm
                          // A refetch changes row_version; remount so the form starts from the new row.
                          key={`${destination.id}-${destination.row_version}`}
                          destination={destination}
                          onDone={() => closeEditor(destination.id)}
                          onReload={reload}
                          onDirtyChange={setDirty}
                        />
                        <ArchiveGroup
                          name={destination.name}
                          isActive={destination.is_active}
                          busy={update.isPending}
                          dirty={dirty}
                          onToggle={() => toggleArchive(destination)}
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
