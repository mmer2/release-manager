import { ROLE_LABELS, type Role } from "../../auth/useSession";
import { DEPLOYMENT_METHOD_LABELS, type DeploymentMethod } from "../components/api";
import { formatPlannedDate } from "../../app/format";
import type { AuditEvent } from "./api";

/** An audit-log event or a release-history event; history leaves usernames out. */
interface EventPerson {
  id: string;
  display_name: string;
  username?: string;
}
export type DescribableEvent = Omit<AuditEvent, "actor" | "subject"> & {
  actor: EventPerson | null;
  subject: EventPerson | null;
};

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
  deployment: "Deployment",
  post_deployment: "Post-deployment",
};

function phaseLabel(phase: string | null): string {
  return (phase && PHASE_LABELS[phase]) ?? phase ?? "";
}

function show(value: unknown, field: string): string {
  // An empty string (a cleared branch, say) reads the same as a value that was never set.
  if (value === null || value === undefined || value === "") {
    // Matches the components table, where an unset method, order or team reads "Not set".
    return ["deployment_method", "deployment_order", "team"].includes(field)
      ? "Not set"
      : "none";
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
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value.join(", ");
  }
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
  if (only?.field === "deployment_order") {
    return {
      sentence: `${label}'s deployment order changed: ${only.from} → ${only.to}`,
      changes: [],
    };
  }
  return { sentence: `${label} was updated`, changes };
}

const MARKDOWN_FIELD_NOTES: Record<string, string> = {
  instructions_md: "Instructions",
  notes_md: "Notes",
  summary_md: "Summary",
};

/**
 * Long Markdown fields are not shown inline; the line just says the field changed. Runs on the
 * raw lines in describeEvent, before any label mapping, because it keys on raw field names.
 */
function withMarkdownNotes(changes: ChangeLine[]): ChangeLine[] {
  return changes.map((c) => {
    const label = MARKDOWN_FIELD_NOTES[c.field];
    return label ? { field: label, from: "", to: "", note: "changed" } : c;
  });
}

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
    changes,
  };
}

/** Release fields in the words the release page uses for them. */
const RELEASE_FIELD_LABELS: Record<string, string> = {
  git_branch: "Git branch",
  detected_pull_requests_removed: "Detected PRs removed",
  label: "Label",
  url: "URL",
  status: "Status",
  reason: "Reason",
  title: "Title",
  phase: "Phase",
  pipeline_url: "Azure DevOps Pipeline URL",
};

/** "example-org/core#1" reads as the page names it: "core #1". */
function pageName(pullRequest: string): string {
  const match = /^[^/]+\/(.+)#(\d+)$/.exec(pullRequest);
  return match ? `${match[1]} #${match[2]}` : `PR ${pullRequest}`;
}

/** What a status change did to a step, as the verb of its sentence. */
function stepStatusVerb(from: unknown, to: unknown): string {
  switch (to) {
    case "done":
      return "done";
    case "skipped":
      return "skipped";
    case "failed":
      return "failed";
    case "not_started":
      return "reset to not started";
    case "in_progress":
      if (from === "not_started") return "started";
      if (from === "failed") return "retried";
      return "back in progress";
    default:
      return "changed";
  }
}

function destinationList(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.join(", ") : "no destinations";
  return typeof value === "string" && value !== "All" ? value : "all destinations";
}

function withReleaseFieldLabels(changes: ChangeLine[]): ChangeLine[] {
  return changes.map((c) => {
    const label = RELEASE_FIELD_LABELS[c.field];
    return label ? { ...c, field: label } : c;
  });
}

function describeReleaseEvent(
  event: DescribableEvent,
  rawLines: ChangeLine[],
): EventDescription | null {
  const lines = withReleaseFieldLabels(rawLines);
  const version = event.entity_label ?? str(event.changes, "version") ?? "(unknown)";
  const release = `release ${version}`;
  const reason = str(event.changes, "reason");
  const component = str(event.changes, "component") ?? "A component";
  // Only a rename carries the label in a link update; otherwise the event has no name for it.
  const renamed = event.changes?.label;
  const newLabel = isDiff(renamed) && typeof renamed.to === "string" ? renamed.to : null;
  const label = str(event.changes, "link") ?? str(event.changes, "label") ?? newLabel;
  const link = label ? `Link "${label}"` : "Link";
  // "owner/repo#number", GitHub's own way of naming a PR.
  const pullRequest = str(event.changes, "pull_request") ?? "(unknown)";
  const destinationName = str(event.changes, "destination");
  const destination = destinationName ?? "A destination";
  // Mid-sentence form of the same fallback.
  const inDestination = destinationName ?? "a destination";
  const step = str(event.changes, "step") ?? "a step";
  switch (event.action) {
    case "release.created": {
      // Events from before owners carry no owner and keep their sentence.
      const owner = str(event.changes, "owner");
      // Recorded only when it isn't the version.
      const branch = str(event.changes, "branch");
      return {
        sentence:
          `Release ${version} created` +
          (branch ? ` on branch ${branch}` : "") +
          (owner ? ` with ${owner} as owner` : ""),
        changes: [],
      };
    }
    case "release.updated": {
      const branch = event.changes?.branch;
      if (isDiff(branch)) {
        // A branch change leads the entry; anything saved with it stays as change lines.
        return {
          sentence: `Branch changed from ${show(branch.from, "branch")} to ${show(branch.to, "branch")}`,
          changes: lines.filter((c) => c.field !== "branch"),
        };
      }
      // An owner change leads the entry; anything else saved with it stays as change lines.
      const owner = event.changes?.owner;
      const newOwner = isDiff(owner) && typeof owner.to === "string" ? owner.to : null;
      return newOwner
        ? {
            sentence: `Release ${version} owner changed to ${newOwner}`,
            changes: lines.filter((c) => c.field !== "owner"),
          }
        : { sentence: `Release ${version} updated`, changes: lines };
    }
    case "release.cancelled":
      return {
        sentence: `Release ${version} cancelled${reason ? `: ${reason}` : ""}`,
        changes: [],
      };
    case "release.marked_ready":
      return { sentence: `Release ${version} marked ready`, changes: [] };
    case "release.returned_to_planning":
      return { sentence: `Release ${version} moved back to planning`, changes: [] };
    case "release.started":
      return { sentence: `Release ${version} started`, changes: [] };
    case "release.completed":
      return { sentence: `Release ${version} marked complete`, changes: [] };
    case "release.reopened":
      return {
        sentence: `Release ${version} reopened${reason ? `: ${reason}` : ""}`,
        changes: [],
      };
    case "release.link_added":
      return { sentence: `${link} added to ${release}`, changes: [] };
    case "release.link_updated":
      // "link" names the link; it is not a change.
      return {
        sentence: `${link} updated on ${release}`,
        changes: lines.filter((c) => c.field !== "link"),
      };
    case "release.link_removed":
      return { sentence: `${link} removed from ${release}`, changes: [] };
    case "release.pull_request_added":
      return { sentence: `PR ${pullRequest} added to ${release}`, changes: [] };
    case "release.pull_request_updated": {
      const change = event.changes?.pull_request;
      return isDiff(change) &&
        typeof change.from === "string" &&
        typeof change.to === "string"
        ? {
            sentence: `PR ${change.from} changed to ${change.to} on ${release}`,
            changes: [],
          }
        : { sentence: `A PR changed on ${release}`, changes: [] };
    }
    case "release.pull_request_detected":
      return {
        sentence: `Found ${pageName(pullRequest)} on branch ${str(event.changes, "branch") ?? "(unknown)"}`,
        changes: [],
      };
    case "release.pull_request_dropped":
      return {
        sentence: `Dropped ${pageName(pullRequest)}: the release no longer checks ${str(event.changes, "repo") ?? "its repository"}`,
        changes: [],
      };
    case "release.pull_request_status_changed": {
      const name = pageName(pullRequest);
      const to = str(event.changes, "to");
      const sentence =
        to === "merged"
          ? `${name} merged`
          : to === "open"
            ? `${name} is open`
            : to === "closed"
              ? `${name} closed without merging`
              : `${name} can't be checked`;
      return { sentence, changes: [] };
    }
    case "release.email_sent":
      return { sentence: releaseEmailSentence(event.changes), changes: [] };
    case "release.pull_request_removed":
      return { sentence: `PR ${pullRequest} removed from ${release}`, changes: [] };
    case "release.component_added":
      return { sentence: `${component} added to ${release}`, changes: [] };
    case "release.component_removed":
      return { sentence: `${component} removed from ${release}`, changes: [] };
    case "release.destination_added": {
      // Older events have no planned_on; they read like an undated add.
      const planned = str(event.changes, "planned_on");
      return {
        sentence: planned
          ? `${destination} added to ${release}, planned for ${formatPlannedDate(planned)}`
          : `${destination} added to ${release}`,
        changes: [],
      };
    }
    case "release.destination_removed":
      return { sentence: `${destination} removed from ${release}`, changes: [] };
    case "release.destination_planned": {
      const planned = event.changes?.planned_on;
      const to = isDiff(planned) && typeof planned.to === "string" ? planned.to : null;
      return {
        sentence: to
          ? `${destination} planned for ${formatPlannedDate(to)}`
          : `${destination} no longer has a planned date`,
        changes: [],
      };
    }
    case "release.component_destinations_changed": {
      const scope = event.changes?.destinations;
      return {
        sentence: `${component} now goes to ${destinationList(isDiff(scope) ? scope.to : null)}`,
        changes: [],
      };
    }
    case "release.step_added": {
      const targets = event.changes?.destinations;
      return {
        sentence: `Step "${step}" added to ${Array.isArray(targets) ? targets.join(", ") : "a destination"}`,
        changes: [],
      };
    }
    case "release.step_updated":
      // "step" and "destination" name the step; they are not changes.
      return {
        sentence: `Step "${step}" updated in ${inDestination}`,
        changes: lines.filter((c) => c.field !== "step" && c.field !== "destination"),
      };
    case "release.step_removed":
      return {
        sentence: `Step "${step}" removed from ${inDestination}`,
        changes: [],
      };
    case "release.step_status_changed": {
      const status = event.changes?.status;
      const verb = isDiff(status) ? stepStatusVerb(status.from, status.to) : "changed";
      return {
        sentence: `Step "${step}" ${verb} in ${inDestination}${reason ? `: ${reason}` : ""}`,
        changes: [],
      };
    }
    case "release.steps_reordered": {
      const phase = phaseLabel(str(event.changes, "phase"));
      return {
        sentence: `${phase ? `${phase} steps` : "Steps"} reordered in ${inDestination}`,
        changes: [],
      };
    }
    default:
      return null;
  }
}

function orderCodes(changes: AuditEvent["changes"], side: "from" | "to"): string {
  const order = changes?.order;
  const codes = isDiff(order) ? order[side] : null;
  return Array.isArray(codes) ? codes.join(" · ") : "none";
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

const RELEASE_EMAIL_NAMES: Record<string, string> = {
  created: "New release email",
  ready: "Ready email",
  ready_again: "Ready again email",
  planning: "Back in planning email",
  cancelled: "Cancelled email",
};

const FAILED_SHOWN = 3;

/** "a, b and c", or "a, b, c and 2 more" past the first few. */
function nameSome(items: string[]): string {
  const extra = items.length - FAILED_SHOWN;
  const parts =
    extra > 0 ? [...items.slice(0, FAILED_SHOWN), `${extra} more`] : [...items];
  const last = parts.pop() ?? "";
  return parts.length ? `${parts.join(", ")} and ${last}` : last;
}

/** What became of a release email. Addresses that failed arrive masked. */
function releaseEmailSentence(changes: AuditEvent["changes"]): string {
  const name = RELEASE_EMAIL_NAMES[str(changes, "email") ?? ""] ?? "Release email";
  if (changes?.configured === false) return `${name} not sent: email isn't set up`;
  const sent = Number(changes?.sent ?? 0);
  const total = Number(changes?.total ?? 0);
  const failed = strings(changes?.failed);
  if (sent === total) {
    return `${name} sent to ${total} ${total === 1 ? "address" : "addresses"}`;
  }
  if (sent === 0) {
    return `${name} not sent to ${total === 1 ? nameSome(failed) : `any of ${total} addresses`}`;
  }
  return `${name} sent to ${sent} of ${total} addresses. Not sent to ${nameSome(failed)}.`;
}

/** Events the background GitHub check writes, so they have no actor. */
const GITHUB_CHECK_ACTIONS = new Set([
  "release.pull_request_status_changed",
  "release.pull_request_detected",
  "release.pull_request_dropped",
]);

/** Who did it, as the Who column reads. GitHub checks have no person behind them. */
export function actorLabel(event: DescribableEvent): string {
  if (event.actor) return `by ${event.actor.display_name}`;
  return GITHUB_CHECK_ACTIONS.has(event.action) ? "GitHub check" : "system";
}

/**
 * Turns an audit event into the sentence a reader scans. Unknown actions fall back to the raw
 * action so new event types stay readable before this table learns them.
 */
export function describeEvent(
  event: DescribableEvent,
  names: NameLookup,
): EventDescription {
  const who = event.actor?.display_name ?? "Someone";
  const target = (event.entity_id && names.get(event.entity_id)) || "a user";
  // The user an event is about, named by the event itself when no user list is loaded.
  const subject = event.subject?.display_name ?? target;
  const lines = withMarkdownNotes(changeLines(event.changes));

  if (event.action.startsWith("release.")) {
    const described = describeReleaseEvent(event, lines);
    if (described) return described;
  }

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
    case "auth.password_reset_requested":
      return { sentence: `Password reset link requested for ${subject}`, changes: [] };
    case "auth.password_reset_completed":
      return { sentence: `${subject} set a new password with a reset link`, changes: [] };
    case "email.test_sent":
      return {
        sentence: `Test email sent to ${str(event.changes, "to") ?? subject}`,
        changes: [],
      };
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
    case "github.token_set": {
      // Never a token: only who GitHub said it reads as.
      const login = str(event.changes, "login");
      return {
        sentence: login ? `GitHub token set (reads as ${login})` : "GitHub token set",
        changes: [],
      };
    }
    case "github.token_removed":
      return { sentence: "GitHub token removed", changes: [] };
    case "github.settings_updated": {
      const parts: string[] = [];
      const minutes = event.changes?.recheck_minutes;
      if (isDiff(minutes)) {
        parts.push(
          `PR re-check interval changed from ${String(minutes.from)} to ${String(minutes.to)} minutes`,
        );
      }
      const detection = event.changes?.pr_detection_enabled;
      if (isDiff(detection)) {
        parts.push(`Automated PR detection turned ${detection.to ? "on" : "off"}`);
      }
      const repos = event.changes?.always_check_repos;
      if (isDiff(repos)) {
        const from = Array.isArray(repos.from) ? repos.from.map(String) : [];
        const to = Array.isArray(repos.to) ? repos.to.map(String) : [];
        const added = to.filter((r) => !from.includes(r));
        const removed = from.filter((r) => !to.includes(r));
        if (added.length) parts.push(`Always check added ${added.join(", ")}`);
        if (removed.length) parts.push(`Always check removed ${removed.join(", ")}`);
        if (!added.length && !removed.length) parts.push("Always check list reordered");
      }
      return {
        sentence: parts.length ? parts.join("; ") : "GitHub settings changed",
        changes: [],
      };
    }
    case "system.app_url_updated": {
      const url = event.changes?.app_url;
      if (isDiff(url)) {
        return {
          sentence:
            url.from == null
              ? `App URL set to ${String(url.to)}`
              : `App URL changed from ${String(url.from)} to ${String(url.to)}`,
          changes: [],
        };
      }
      return { sentence: "App URL changed", changes: [] };
    }
    case "release_emails.updated": {
      const added = strings(event.changes?.added);
      const removed = strings(event.changes?.removed);
      const parts = [
        ...(added.length ? [`added ${added.join(", ")}`] : []),
        ...(removed.length ? [`removed ${removed.join(", ")}`] : []),
      ];
      return {
        sentence: `Release emails ${parts.length ? parts.join("; ") : "changed"}`,
        changes: [],
      };
    }
    case "email.settings_updated":
      return describeEmailSettings(event.changes);
    default:
      return {
        sentence: `${event.action} on ${event.entity_type}${event.entity_id ? ` ${event.entity_id}` : ""}`,
        changes: lines,
      };
  }
}

const PROVIDER_LABELS: Record<string, string> = {
  off: "Off",
  resend: "Resend",
  ses: "AWS SES",
};

const EMAIL_FIELD_LABELS: Record<string, string> = {
  email_from: "From",
  ses_region: "Region",
  ses_access_key_id: "Access key ID",
};

// Saved credentials are audited only as "set" or "cleared", never their value.
const EMAIL_SECRET_LABELS: Record<string, string> = {
  resend_api_key: "API key",
  ses_secret_access_key: "Secret access key",
};

function describeEmailSettings(changes: AuditEvent["changes"]): EventDescription {
  const lines: ChangeLine[] = [];
  for (const [field, value] of Object.entries(changes ?? {})) {
    if (field in EMAIL_FIELD_LABELS && isDiff(value)) {
      lines.push({
        field: EMAIL_FIELD_LABELS[field],
        from: show(value.from, field),
        to: show(value.to, field),
      });
    } else if (field in EMAIL_SECRET_LABELS && typeof value === "string") {
      lines.push({ field: EMAIL_SECRET_LABELS[field], from: "", to: "", note: value });
    }
  }
  const provider = changes?.provider;
  if (!isDiff(provider)) return { sentence: "Email settings changed", changes: lines };
  const label = (value: unknown) =>
    typeof value === "string" ? (PROVIDER_LABELS[value] ?? value) : null;
  const from = label(provider.from);
  const to = label(provider.to);
  const sentence =
    provider.to === "off"
      ? "Email turned off"
      : from === null || provider.from === "off"
        ? `Email provider set to ${to}`
        : `Email provider changed from ${from} to ${to}`;
  return { sentence, changes: lines };
}
