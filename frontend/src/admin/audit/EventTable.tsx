/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role --
   The table is restyled with display:grid/block. Browsers (Safari/VoiceOver, older Chromium) drop
   native table semantics after a display override, and ARIA in HTML permits restating the roles
   to restore them. */
import { formatClock, formatDay } from "../../app/format";
import { describeEvent, type DescribableEvent, type NameLookup } from "./describe";

/** Every event carries the users it names, so no role needs the user list to read events. */
export function namesFrom(events: readonly DescribableEvent[]): NameLookup {
  return new Map(
    events.flatMap((e) =>
      [e.actor, e.subject].flatMap((p) => (p ? [[p.id, p.display_name] as const] : [])),
    ),
  );
}

function entityLabel(event: DescribableEvent, names: NameLookup): string {
  // Users are named from the event's people; catalogue items carry their own current name.
  const name =
    event.entity_label ?? (event.entity_id ? names.get(event.entity_id) : undefined);
  // No id means no specific entity (e.g. a sign-in by an unknown username): nothing to show.
  if (!event.entity_id) return "";
  return `${event.entity_type} ${name ?? event.entity_id}`;
}

interface RowProps {
  event: DescribableEvent;
  names: NameLookup;
  fresh: boolean;
  showEntity: boolean;
  showCode: boolean;
}

function EventRow({ event, names, fresh, showEntity, showCode }: RowProps) {
  const { sentence, changes } = describeEvent(event, names);
  return (
    <tr role="row" className={fresh ? "cue cue-arrived" : "cue"}>
      <th role="rowheader" scope="row" className="cue-what">
        {sentence}
      </th>
      {showCode && (
        <td role="cell" className="cue-code">
          <code>{event.action}</code>
        </td>
      )}
      <td role="cell" className="cue-who">
        {event.actor ? `by ${event.actor.display_name}` : "system"}
      </td>
      <td role="cell" className="cue-entity">
        {showEntity ? entityLabel(event, names) : ""}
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

interface TableProps {
  caption: string;
  /** Viewer's zone name, for the time column header. */
  zone: string;
  rows: readonly DescribableEvent[];
  names: NameLookup;
  /** Events that arrived on refresh; only they get the arrival cue. */
  freshIds?: ReadonlySet<number>;
  /** Off where every event is about the same thing (a release's own history). */
  showEntity?: boolean;
  /** Off where readers want the sentence alone (a release's own history). */
  showCode?: boolean;
}

/** Sentence-led event entries: the sentence heads each row, the time is right-aligned. */
export function EventTable({
  caption,
  zone,
  rows,
  names,
  freshIds,
  showEntity = true,
  showCode = true,
}: TableProps) {
  return (
    <table role="table" className="cue-table">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="sr-only">
        <tr role="row">
          <th role="columnheader" scope="col">
            Summary
          </th>
          {showCode && (
            <th role="columnheader" scope="col">
              Action
            </th>
          )}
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
            fresh={freshIds?.has(event.id) ?? false}
            showEntity={showEntity}
            showCode={showCode}
          />
        ))}
      </tbody>
    </table>
  );
}

export function SkeletonRows() {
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
