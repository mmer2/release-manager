import { ROLE_LABELS, type Role } from "../../auth/useSession";
import { DEPLOYMENT_METHOD_LABELS, type DeploymentMethod } from "../components/api";
import type { AuditEvent } from "./api";

export interface ChangeLine {
  field: string;
  from: string;
  to: string;
  /** Shown instead of "from -> to" when the values are too long to read inline. */
  note?: string;
}

export interface EventDescription {
  sentence: string;
  /** from -> to per field; empty when the sentence already says everything. */
  changes: ChangeLine[];
}

/** Display names of users by id; entries are optional because only managers can list users. */
export type NameLookup = ReadonlyMap<string, string>;

const PHASE_LABELS: Record<string, string> = {
  pre_deployment: "Pre-deployment",
  post_deployment: "Post-deployment",
};

function phaseLabel(phase: string | null): string {
  return (phase && PHASE_LABELS[phase]) ?? phase ?? "";
}

function show(value: unknown, field: string): string {
  if (value === null || value === undefined) {
    // Matches the components table, where an unset method reads "Not set".
    return field === "deployment_method" ? "Not set" : "none";
  }
  if (field === "role" && typeof value === "string") {
    return ROLE_LABELS[value as Role] ?? value;
  }
  if (field === "deployment_method" && typeof value === "string") {
    return DEPLOYMENT_METHOD_LABELS[value as DeploymentMethod] ?? value;
  }
  if (field === "phase" && typeof value === "string") {
    return PHASE_LABELS[value] ?? value;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function isDiff(value: unknown): value is { from?: unknown; to?: unknown } {
  return (
    typeof value === "object" && value !== null && ("from" in value || "to" in value)
  );
}

/** Every changed field as "from -> to". Values that are not a from/to pair are shown as the new value. */
export function changeLines(changes: AuditEvent["changes"]): ChangeLine[] {
  if (!changes) return [];
  return Object.entries(changes).map(([field, value]) =>
    isDiff(value)
      ? { field, from: show(value.from, field), to: show(value.to, field) }
      : { field, from: "none", to: show(value, field) },
  );
}

function str(changes: AuditEvent["changes"], key: string): string | null {
  const value = changes?.[key];
  return typeof value === "string" ? value : null;
}

function describeUserUpdate(name: string, changes: ChangeLine[]): EventDescription {
  const only = changes.length === 1 ? changes[0] : null;
  if (only?.field === "role") {
    return { sentence: `${name}'s role changed: ${only.from} → ${only.to}`, changes: [] };
  }
  if (only?.field === "is_active") {
    return {
      sentence: `${name} was ${only.to === "Yes" ? "reactivated" : "deactivated"}`,
      changes: [],
    };
  }
  if (only?.field === "display_name") {
    return { sentence: `${name} was renamed: ${only.from} → ${only.to}`, changes: [] };
  }
  if (only?.field === "email") {
    // Existing users start with no email, so the first one reads as set, not changed from "none".
    return {
      sentence:
        only.from === "none"
          ? `${name}'s email was set to ${only.to}`
          : `${name}'s email changed: ${only.from} → ${only.to}`,
      changes: [],
    };
  }
  return { sentence: `${name} was updated`, changes };
}

function describeCatalogueUpdate(
  kind: "Component" | "Destination",
  label: string,
  changes: ChangeLine[],
): EventDescription {
  const only = changes.length === 1 ? changes[0] : null;
  if (only?.field === "is_active") {
    return {
      sentence: `${label} was ${only.to === "Yes" ? "restored" : "archived"}`,
      changes: [],
    };
  }
  if (only?.field === "name") {
    return { sentence: `${kind} renamed: ${only.from} → ${only.to}`, changes: [] };
  }
  return { sentence: `${label} was updated`, changes };
}

const MARKDOWN_FIELD_NOTES: Record<string, string> = {
  instructions_md: "instructions",
  notes_md: "notes",
};

function describeTemplateUpdate(title: string, changes: ChangeLine[]): EventDescription {
  const only = changes.length === 1 ? changes[0] : null;
  if (only?.field === "title") {
    return {
      sentence: `Template step renamed: "${only.from}" → "${only.to}"`,
      changes: [],
    };
  }
  if (only?.field === "phase") {
    return { sentence: `Template step "${title}" moved to ${only.to}`, changes: [] };
  }
  return {
    sentence: `Template step "${title}" updated`,
    changes: changes.map((c) => {
      const label = MARKDOWN_FIELD_NOTES[c.field];
      return label ? { field: label, from: "", to: "", note: "changed" } : c;
    }),
  };
}

function orderCodes(changes: AuditEvent["changes"], side: "from" | "to"): string {
  const order = changes?.order;
  const codes = isDiff(order) ? order[side] : null;
  return Array.isArray(codes) ? codes.join(" · ") : "none";
}

/**
 * Turns an audit event into the sentence a reader scans. Unknown actions fall back to the raw
 * action so new event types stay readable before this table learns them.
 */
export function describeEvent(event: AuditEvent, names: NameLookup): EventDescription {
  const who = event.actor?.display_name ?? "Someone";
  const target = (event.entity_id && names.get(event.entity_id)) || "a user";
  const lines = changeLines(event.changes);

  switch (event.action) {
    case "user.created": {
      const name = str(event.changes, "display_name") ?? target;
      const role = str(event.changes, "role");
      const label = role ? (ROLE_LABELS[role as Role] ?? role) : null;
      return { sentence: `New user ${name}${label ? ` · ${label}` : ""}`, changes: [] };
    }
    case "user.updated":
      return describeUserUpdate(target === "a user" ? "A user" : target, lines);
    case "user.password_reset":
      return { sentence: `Password reset for ${target}`, changes: [] };
    case "component.created":
      return {
        sentence:
          `New component ${str(event.changes, "name") ?? event.entity_label ?? ""}`.trim(),
        changes: [],
      };
    case "component.updated":
      return describeCatalogueUpdate(
        "Component",
        event.entity_label ?? "a component",
        lines,
      );
    case "destination.created": {
      const name = str(event.changes, "name") ?? event.entity_label ?? "";
      const code = str(event.changes, "code");
      return {
        sentence: `New destination ${name}${code ? ` (${code})` : ""}`.trim(),
        changes: [],
      };
    }
    case "destination.updated":
      return describeCatalogueUpdate(
        "Destination",
        event.entity_label ?? "a destination",
        lines,
      );
    case "destination.reordered":
      return {
        sentence: `Destination order changed: ${orderCodes(event.changes, "from")} → ${orderCodes(event.changes, "to")}`,
        changes: [],
      };
    case "template_step.created": {
      const title =
        event.entity_label ?? str(event.changes, "title") ?? "a template step";
      const phase = phaseLabel(str(event.changes, "phase"));
      return {
        sentence: `Template step "${title}" added${phase ? ` to ${phase}` : ""}`,
        changes: [],
      };
    }
    case "template_step.updated":
      return describeTemplateUpdate(
        event.entity_label ?? str(event.changes, "title") ?? "a template step",
        lines,
      );
    case "template_step.removed":
      // The row is gone, so the title only survives in the event itself.
      return {
        sentence: `Template step "${str(event.changes, "title") ?? event.entity_label ?? "a template step"}" removed`,
        changes: [],
      };
    case "template.reordered": {
      const phase = phaseLabel(str(event.changes, "phase"));
      return { sentence: `${phase ? `${phase} steps` : "Steps"} reordered`, changes: [] };
    }
    case "auth.login_succeeded":
      return { sentence: `${who} signed in`, changes: [] };
    case "auth.login_failed": {
      const username = str(event.changes, "username") ?? event.actor?.username;
      return {
        sentence: username ? `Failed sign-in as ${username}` : "Failed sign-in attempt",
        changes: [],
      };
    }
    case "auth.locked_out":
      return {
        sentence:
          target === "a user"
            ? "An account was locked after repeated failed sign-ins"
            : `${target}'s account was locked after repeated failed sign-ins`,
        changes: [],
      };
    case "auth.logout":
      return { sentence: `${who} signed out`, changes: [] };
    case "auth.password_changed":
      return { sentence: `${who} changed their password`, changes: [] };
    case "auth.password_change_failed":
      return { sentence: `${who} failed to change their password`, changes: [] };
    default:
      return {
        sentence: `${event.action} on ${event.entity_type}${event.entity_id ? ` ${event.entity_id}` : ""}`,
        changes: lines,
      };
  }
}
