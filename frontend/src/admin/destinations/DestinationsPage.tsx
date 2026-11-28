import { Fragment, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { errorMessage } from "../../app/format";
import { ArchiveGroup } from "../ArchiveGroup";
import {
  useDestinations,
  useReorderDestinations,
  useUpdateDestination,
  type Destination,
} from "./api";
import { DestinationForm } from "./DestinationForm";

type Direction = "up" | "down";

const moveButtonId = (id: string, direction: Direction) => `move-${id}-${direction}`;

function DestinationRow({
  destination,
  position,
  isFirst,
  isLast,
  expanded,
  moveHeldBy,
  onEdit,
  onMove,
}: {
  destination: Destination;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  expanded: boolean;
  /** Id of the caption explaining why moving is held; set while the open edit form is dirty. */
  moveHeldBy: string | undefined;
  onEdit: () => void;
  onMove: (direction: Direction) => void;
}) {
  return (
    <tr className={destination.is_active ? undefined : "row-inactive"}>
      <td className="cue-pos">{position}</td>
      <th scope="row" className="cell-name">
        {destination.name}
      </th>
      <td>{destination.code}</td>
      <td>
        <span className={destination.is_active ? "status" : "status status-off"}>
          {destination.is_active ? "Active" : "Archived"}
        </span>
      </td>
      <td className="cell-actions">
        <div className="row-actions">
          <button
            type="button"
            id={moveButtonId(destination.id, "up")}
            className="btn btn-quiet btn-small btn-move"
            aria-label={`Move ${destination.name} up`}
            aria-disabled={isFirst || !!moveHeldBy}
            aria-describedby={moveHeldBy}
            onClick={() => onMove("up")}
          >
            Up
          </button>
          <button
            type="button"
            id={moveButtonId(destination.id, "down")}
            className="btn btn-quiet btn-small btn-move"
            aria-label={`Move ${destination.name} down`}
            aria-disabled={isLast || !!moveHeldBy}
            aria-describedby={moveHeldBy}
            onClick={() => onMove("down")}
          >
            Down
          </button>
          <button
            type="button"
            id={`edit-${destination.id}`}
            className="btn btn-quiet btn-small"
            aria-expanded={expanded}
            onClick={onEdit}
          >
            Edit
          </button>
        </div>
      </td>
    </tr>
  );
}

export function DestinationsPage() {
  const client = useQueryClient();
  const destinations = useDestinations();
  const update = useUpdateDestination();
  const reorder = useReorderDestinations();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  // Set after a move succeeds; the effect below applies it once the new order has rendered.
  const focusTarget = useRef<{ id: string; direction: Direction } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const heldCaptionId = useId();

  const list = destinations.data ?? [];

  // A reorder refetch moves the row in the DOM, so focus is restored explicitly. At the end of
  // the list the same button is now disabled, so focus goes to its partner instead. Runs every
  // render on purpose: the target is only set once the refetched list is already in place.
  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    const index = list.findIndex((d) => d.id === target.id);
    if (index === -1) return;
    const atEnd = target.direction === "up" ? index === 0 : index === list.length - 1;
    const other: Direction = target.direction === "up" ? "down" : "up";
    document
      .getElementById(moveButtonId(target.id, atEnd ? other : target.direction))
      ?.focus();
  });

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

  function move(destination: Destination, direction: Direction) {
    // A reorder bumps row_version, which remounts the open edit form and drops what was typed.
    if (reorder.isPending || dirty) return;
    const from = list.findIndex((d) => d.id === destination.id);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from === -1 || to < 0 || to >= list.length) return;

    // The endpoint wants every destination, archived ones included.
    const ids = list.map((d) => d.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    setNotice("");
    update.reset();
    // expectedIds is the order on screen; the server refuses the move if it has changed since.
    reorder.mutate(
      { ids, expectedIds: list.map((d) => d.id) },
      {
        onSuccess: () => {
          focusTarget.current = { id: destination.id, direction };
          setNotice(`${destination.name} moved ${direction}.`);
        },
        // invalid_order means the list changed under us; refetch so the next move is valid.
        onError: (error) => {
          if (error instanceof ApiError && error.code === "invalid_order") {
            void client.invalidateQueries({ queryKey: ["destinations"] });
          }
        },
      },
    );
  }

  function reload() {
    setOpenId(null);
    update.reset();
    reorder.reset();
    void client.invalidateQueries({ queryKey: ["destinations"] });
  }

  const writeError = update.error ?? reorder.error;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Destinations</h1>
          <p className="page-lede">
            Where releases deploy, in the order they usually run. Archived destinations
            stay listed but can&apos;t be picked for new releases.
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
      {writeError && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(writeError)}</p>
          {writeError instanceof ApiError &&
            (writeError.code === "stale_row_version" ||
              writeError.code === "invalid_order") && (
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
            <caption className="sr-only">Destinations in run order</caption>
            <thead>
              <tr>
                <th scope="col" className="col-cue">
                  <span className="sr-only">Position</span>
                </th>
                <th scope="col">Name</th>
                <th scope="col">Code</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((destination, index) => (
                <Fragment key={destination.id}>
                  <DestinationRow
                    destination={destination}
                    position={index + 1}
                    isFirst={index === 0}
                    isLast={index === list.length - 1}
                    expanded={openId === destination.id}
                    moveHeldBy={dirty ? heldCaptionId : undefined}
                    onMove={(direction) => move(destination, direction)}
                    onEdit={() => {
                      update.reset();
                      setNotice("");
                      setOpenId(openId === destination.id ? null : destination.id);
                    }}
                  />
                  {openId === destination.id && (
                    <tr className="row-panel">
                      <td colSpan={5}>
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
                          captionId={heldCaptionId}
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
