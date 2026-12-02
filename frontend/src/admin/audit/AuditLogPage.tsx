/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role --
   The table is restyled with display:grid/block. Browsers (Safari/VoiceOver, older Chromium) drop
   native table semantics after a display override, and ARIA in HTML permits restating the roles
   to restore them. */
import { useEffect, useRef, useState } from "react";
import { Field, SelectField } from "../../app/Field";
import { errorMessage, formatClock, formatDay, zoneName } from "../../app/format";
import {
  AUDIT_REFRESH_MS,
  useAuditEvents,
  useLatestAuditEvents,
  type AuditEvent,
  type AuditFilters,
} from "./api";
import { describeEvent, type NameLookup } from "./describe";

const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  { value: "user.", label: "User changes" },
  { value: "auth.", label: "Sign-in and passwords" },
  { value: "component.", label: "Component changes" },
  { value: "destination.", label: "Destination changes" },
  { value: "template*", label: "Runbook template changes" },
  { value: "release.", label: "Release changes" },
];

interface FilterState {
  query: string;
  action: string;
  from: string;
  to: string;
}

const NO_FILTERS: FilterState = { query: "", action: "", from: "", to: "" };

/** Waits for typing to pause so a person search costs one request, not one per keystroke. */
const SEARCH_DELAY_MS = 300;

function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  // Clearing applies at once: the full list should come back without a lag.
  return value === "" ? "" : settled;
}

function localDay(value: string, offsetDays: number): string {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d + offsetDays).toISOString();
}

function toApiFilters(f: FilterState): AuditFilters {
  return {
    q: f.query.trim() || undefined,
    action: f.action || undefined,
    occurredFrom: f.from ? localDay(f.from, 0) : undefined,
    // The server's upper bound is exclusive, so "to" means the end of the chosen day.
    occurredTo: f.to ? localDay(f.to, 1) : undefined,
  };
}

function entityLabel(event: AuditEvent, names: NameLookup): string {
  // Users are named from the event's people; catalogue items carry their own current name.
  const name =
    event.entity_label ?? (event.entity_id ? names.get(event.entity_id) : undefined);
  // No id means no specific entity (e.g. a sign-in by an unknown username): nothing to show.
  if (!event.entity_id) return "";
  return `${event.entity_type} ${name ?? event.entity_id}`;
}

function EventRow({
  event,
  names,
  fresh,
}: {
  event: AuditEvent;
  names: NameLookup;
  fresh: boolean;
}) {
  const { sentence, changes } = describeEvent(event, names);
  return (
    <tr role="row" className={fresh ? "cue cue-arrived" : "cue"}>
      <th role="rowheader" scope="row" className="cue-what">
        {sentence}
      </th>
      <td role="cell" className="cue-code">
        <code>{event.action}</code>
      </td>
      <td role="cell" className="cue-who">
        {event.actor ? `by ${event.actor.display_name}` : "system"}
      </td>
      <td role="cell" className="cue-entity">
        {entityLabel(event, names)}
      </td>
      <td role="cell" className="cue-changes">
        {changes.length > 0 && (
          <ul className="change-list">
            {changes.map((c) => (
              <li key={c.field}>
                <span className="change-field">{c.field}</span>
                <span className="change-values">{c.note ?? `${c.from} → ${c.to}`}</span>
              </li>
            ))}
          </ul>
        )}
      </td>
      <td role="cell" className="cue-when">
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
          <span className="skeleton-bar skeleton-text" />
          <span className="skeleton-bar skeleton-time" />
        </div>
      ))}
    </div>
  );
}

export function AuditLogPage({ refreshMs = AUDIT_REFRESH_MS }: { refreshMs?: number }) {
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [announcement, setAnnouncement] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const settledQuery = useDebounced(filters.query, SEARCH_DELAY_MS);
  const searchedFor = settledQuery.trim();

  const rangeError =
    filters.from && filters.to && filters.to < filters.from
      ? "Choose a date on or after From."
      : undefined;
  // The query only reaches the server once typing settles; the other filters apply at once.
  const apiFilters = toApiFilters({ ...filters, query: settledQuery });
  const events = useAuditEvents(apiFilters, !rangeError);

  const set = (key: keyof FilterState) => (value: string) => {
    setAnnouncement("");
    setFilters((f) => ({ ...f, [key]: value }));
  };
  function clearSearch() {
    set("query")("");
    searchInput.current?.focus();
  }
  const isFiltered = Object.values(filters).some(Boolean);
  const loaded = (events.data?.pages ?? []).flatMap((p) => p.items);
  const latest = useLatestAuditEvents(
    apiFilters,
    !!events.data && !rangeError,
    refreshMs,
  );
  // Events newer than anything the list loaded: they join the top, and only they get the cue.
  const topLoadedId = events.data?.pages[0]?.items[0]?.id ?? 0;
  const newer = (latest.data?.items ?? []).filter((e) => e.id > topLoadedId);
  const rows = [...newer, ...loaded];
  const freshIds = new Set(newer.map((e) => e.id));
  const total = rows.length;
  const zone = zoneName();

  // Every event carries the users it names, so no role needs the user list to read the log.
  const names: NameLookup = new Map(
    rows.flatMap((e) =>
      [e.actor, e.subject].flatMap((p) => (p ? [[p.id, p.display_name] as const] : [])),
    ),
  );

  async function loadMore() {
    const result = await events.fetchNextPage();
    const last = result.data?.pages.at(-1)?.items.length;
    if (last) setAnnouncement(`Loaded ${last} more ${last === 1 ? "event" : "events"}.`);
  }

  return (
    <>
      <h1 className="page-title">Audit log</h1>
      <p className="page-lede">
        Every action, newest first. Times are shown in {zone}, your local time zone.
      </p>

      <form
        className="filters"
        aria-label="Filter audit events"
        onSubmit={(e) => e.preventDefault()}
      >
        <div role="search" className="filters-search">
          <Field
            ref={searchInput}
            label="Search users"
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={filters.query}
            onChange={(e) => set("query")(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filters.query) {
                e.preventDefault();
                set("query")("");
              }
            }}
          />
        </div>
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
        {latest.isError && events.data && (
          <p role="status" className="live-paused">
            Live updates paused.
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => void latest.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {events.isError && !events.data ? (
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
        ) : total === 0 && searchedFor ? (
          <div className="book-empty">
            <p className="book-empty-title">No events involving “{searchedFor}”</p>
            <p className="book-empty-hint">
              Search matches the person who did something or the user it was done to, by
              username or display name.
            </p>
            <button
              type="button"
              className="btn btn-quiet empty-action"
              onClick={clearSearch}
            >
              Clear search
            </button>
          </div>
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
          <table role="table" className="cue-table">
            <caption className="sr-only">Audit events, newest first</caption>
            <thead role="rowgroup" className="sr-only">
              <tr role="row">
                <th role="columnheader" scope="col">
                  Summary
                </th>
                <th role="columnheader" scope="col">
                  Action
                </th>
                <th role="columnheader" scope="col">
                  User
                </th>
                <th role="columnheader" scope="col">
                  Entity
                </th>
                <th role="columnheader" scope="col">
                  Changes
                </th>
                <th role="columnheader" scope="col">{`Time (${zone})`}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((event) => (
                <EventRow
                  key={event.id}
                  event={event}
                  names={names}
                  fresh={freshIds.has(event.id)}
                />
              ))}
            </tbody>
          </table>
        )}
        {events.isError && events.data && (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(events.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() =>
                void (events.isFetchNextPageError
                  ? events.fetchNextPage()
                  : events.refetch())
              }
            >
              Retry
            </button>
          </div>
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
        {announcement ||
          (freshIds.size
            ? `${freshIds.size} new ${freshIds.size === 1 ? "event" : "events"}.`
            : "")}
      </p>
    </>
  );
}
