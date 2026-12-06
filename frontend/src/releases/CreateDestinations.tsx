import { useId, type Ref } from "react";
import { destinationLabel } from "./ComponentDestinations";

export interface DestinationErrors {
  destination?: string;
  plannedOn?: string;
}

interface Props {
  /** Active catalogue destinations, in name order. */
  options: { id: string; name: string; code: string }[];
  ticked: string[];
  /** Typed planned dates by destination id, kept for unticked rows too. */
  dates: Record<string, string>;
  /** Reports the ticked ids in the options' order. */
  onTickedChange: (ticked: string[]) => void;
  onDateChange: (id: string, value: string) => void;
  errorsFor: (id: string) => DestinationErrors;
  firstRef?: Ref<HTMLInputElement>;
}

/**
 * The create form's destinations: a tick per destination and, while ticked, its planned date.
 * Unticking only hides the date, so ticking again brings back what was typed.
 */
export function CreateDestinations({
  options,
  ticked,
  dates,
  onTickedChange,
  onDateChange,
  errorsFor,
  firstRef,
}: Props) {
  const prefix = useId();

  function toggle(id: string, on: boolean) {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    onTickedChange(options.map((o) => o.id).filter((x) => next.has(x)));
  }

  return (
    <ul className="create-destinations">
      {options.map((d, index) => {
        const on = ticked.includes(d.id);
        const errors = on ? errorsFor(d.id) : {};
        const rowId = `${prefix}-${d.id}`;
        return (
          <li key={d.id} className="create-destination" data-destination={d.id}>
            <label className="check">
              <input
                type="checkbox"
                ref={index === 0 ? firstRef : undefined}
                checked={on}
                aria-invalid={errors.destination ? true : undefined}
                aria-describedby={errors.destination ? `${rowId}-error` : undefined}
                onChange={(e) => toggle(d.id, e.target.checked)}
              />
              <span>{destinationLabel(d)}</span>
            </label>
            {on && (
              <div className="field create-destination-date">
                <label htmlFor={`${rowId}-date`}>
                  Planned<span className="sr-only"> date for {d.name}</span>
                </label>
                <input
                  id={`${rowId}-date`}
                  type="date"
                  name={`planned_on-${d.code}`}
                  value={dates[d.id] ?? ""}
                  aria-invalid={errors.plannedOn ? true : undefined}
                  aria-describedby={errors.plannedOn ? `${rowId}-date-error` : undefined}
                  onChange={(e) => onDateChange(d.id, e.target.value)}
                />
              </div>
            )}
            {errors.destination && (
              <p id={`${rowId}-error`} className="field-error create-destination-error">
                {errors.destination}
              </p>
            )}
            {errors.plannedOn && (
              <p
                id={`${rowId}-date-error`}
                className="field-error create-destination-date-error"
              >
                {errors.plannedOn}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
