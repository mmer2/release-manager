import { useMemo, useState } from "react";
import { Field, SelectField } from "../../app/Field";
import { errorMessage, formatClock, formatDay } from "../../app/format";
import { hasPermission, useSession } from "../../auth/useSession";
import { useUsers } from "../users/api";
import { useAuditEvents, type AuditEvent, type AuditFilters } from "./api";
import { describeEvent, type NameLookup } from "./describe";

const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  { value: "user.", label: "User changes" },
  { value: "auth.", label: "Sign-in and passwords" },
];

interface FilterState {
  actorId: string;
  action: string;
  from: string;
  to: string;
}

const NO_FILTERS: FilterState = { actorId: "", action: "", from: "", to: "" };

function localDay(value: string, offsetDays: number): string {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d + offsetDays).toISOString();
}

function toApiFilters(f: FilterState): AuditFilters {
  return {
    actorId: f.actorId || undefined,
    action: f.action || undefined,
    occurredFrom: f.from ? localDay(f.from, 0) : undefined,
    // The server's upper bound is exclusive, so "to" means the end of the chosen day.
    occurredTo: f.to ? localDay(f.to, 1) : undefined,
  };
}

function entityLabel(event: AuditEvent, names: NameLookup): string {
  const name = event.entity_id ? names.get(event.entity_id) : undefined;
  // No id means no specific entity (e.g. a sign-in by an unknown username): nothing to show.
  if (!event.entity_id) return "";
  return `${event.entity_type} ${name ?? event.entity_id}`;
}

function EventRow({
  event,
  names,
  arrived,
}: {
  event: AuditEvent;
  names: NameLookup;
  arrived: boolean;
}) {
  const { sentence, changes } = describeEvent(event, names);
  return (
    <tr className={arrived ? "cue cue-arrived" : "cue"}>
      <th scope="row" className="cue-id">
        {event.id}
      </th>
      <td className="cue-what">{sentence}</td>
      <td className="cue-code">
        <code>{event.action}</code>
      </td>
      <td className="cue-who">
        {event.actor ? `by ${event.actor.display_name}` : "system"}
      </td>
      <td className="cue-entity">{entityLabel(event, names)}</td>
      <td className="cue-changes">
        {changes.length > 0 && (
          <ul className="change-list">
            {changes.map((c) => (
              <li key={c.field}>
                <span className="change-field">{c.field}</span>
                <span className="change-values">{`${c.from} → ${c.to}`}</span>
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="cue-when">
        <time dateTime={event.occurred_at} className="cue-clock">
          {formatClock(event.occurred_at)}
        </time>
        <span className="cue-day">{formatDay(event.occurred_at)}</span>
      </td>
    </tr>
  );
}

function SkeletonRows() {
  return (
    <div className="cue-skeleton" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="skeleton-row">
          <span className="skeleton-bar skeleton-id" />
          <span className="skeleton-bar skeleton-text" />
          <span className="skeleton-bar skeleton-time" />
        </div>
      ))}
    </div>
  );
}

export function AuditLogPage() {
  const { me } = useSession();
  const canListUsers = me ? hasPermission(me, "manage_users") : false;
  const users = useUsers(canListUsers);
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [announcement, setAnnouncement] = useState("");

  const rangeError =
    filters.from && filters.to && filters.to < filters.from
      ? "Choose a date on or after From."
      : undefined;
  const events = useAuditEvents(toApiFilters(filters), !rangeError);

  const names: NameLookup = useMemo(
    () => new Map((users.data ?? []).map((u) => [u.id, u.display_name])),
    [users.data],
  );

  const set = (key: keyof FilterState) => (value: string) => {
    setAnnouncement("");
    setFilters((f) => ({ ...f, [key]: value }));
  };
  const isFiltered = Object.values(filters).some(Boolean);
  const pages = events.data?.pages ?? [];
  const total = pages.reduce((n, p) => n + p.items.length, 0);

  async function loadMore() {
    const result = await events.fetchNextPage();
    const last = result.data?.pages.at(-1)?.items.length;
    if (last) setAnnouncement(`Loaded ${last} more ${last === 1 ? "event" : "events"}.`);
  }

  return (
    <>
      <h1 className="page-title">Audit log</h1>
      <p className="page-lede">
        Every action, newest first. Times are shown in your local time zone.
      </p>

      <form
        className="filters"
        aria-label="Filter audit events"
        onSubmit={(e) => e.preventDefault()}
      >
        {canListUsers && (
          <SelectField
            label="User"
            value={filters.actorId}
            onChange={(e) => set("actorId")(e.target.value)}
          >
            <option value="">All users</option>
            {(users.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name}
              </option>
            ))}
          </SelectField>
        )}
        <SelectField
          label="Action"
          value={filters.action}
          onChange={(e) => set("action")(e.target.value)}
        >
          {ACTION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
        <Field
          label="From"
          type="date"
          value={filters.from}
          onChange={(e) => set("from")(e.target.value)}
        />
        <Field
          label="To"
          type="date"
          value={filters.to}
          error={rangeError}
          onChange={(e) => set("to")(e.target.value)}
        />
        {isFiltered && (
          <button
            type="button"
            className="btn btn-quiet filters-clear"
            onClick={() => setFilters(NO_FILTERS)}
          >
            Clear filters
          </button>
        )}
      </form>

      <section className="panel book" aria-busy={events.isPending && !rangeError}>
        {events.isError ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(events.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void events.refetch()}
            >
              Retry
            </button>
          </div>
        ) : events.isPending && !rangeError ? (
          <>
            <p className="sr-only" role="status">
              Loading events
            </p>
            <SkeletonRows />
          </>
        ) : total === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No events match these filters.</p>
            <p className="book-empty-hint">
              {isFiltered
                ? "Widen the date range or clear a filter to see more."
                : "Events appear here as people sign in and change things."}
            </p>
          </div>
        ) : (
          <table className="cue-table">
            <caption className="sr-only">Audit events, newest first</caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">Event</th>
                <th scope="col">Summary</th>
                <th scope="col">Action</th>
                <th scope="col">User</th>
                <th scope="col">Entity</th>
                <th scope="col">Changes</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {pages.flatMap((page, index) =>
                page.items.map((event) => (
                  <EventRow
                    key={event.id}
                    event={event}
                    names={names}
                    arrived={index > 0}
                  />
                )),
              )}
            </tbody>
          </table>
        )}
        {events.hasNextPage && (
          <div className="book-more">
            <button
              type="button"
              className="btn btn-quiet"
              aria-disabled={events.isFetchingNextPage}
              onClick={() => {
                if (!events.isFetchingNextPage) void loadMore();
              }}
            >
              {events.isFetchingNextPage ? "Loading" : "Load more"}
            </button>
          </div>
        )}
      </section>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </>
  );
}
