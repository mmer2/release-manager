# Slice 5 — Running a release: design

**Date:** 2026-12-05. **Parent spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md` (§2 roles, §3 "State machines", §4 screens 2–4). Slice 5 of 6. Where this document and the parent spec disagree, this document wins: it records decisions made after Slices 1–4 were built.

## 1. Intent

Release night. An Ops engineer works through each destination's runbook and records every step as it is carried out by hand in other systems. Team Leads tick their own engineering steps. Everyone else watches. The app replaces the spreadsheet as the one place that shows, at any moment, how far each destination has got, without letting a rollup hide a failed or unfinished step (PRODUCT.md principle 2, "Per-destination honesty").

Slices 1–4 built everything up to this point: catalogues, template, releases, destinations, component scope and editable per-destination runbooks. Nothing can be ticked yet. This slice makes the runbook something you run.

### Goals
- Record a step's status: not started, in progress, done, skipped or failed. Timestamps and the person are stamped automatically.
- One click marks a step done. Start, skip, fail and undo are secondary actions.
- Destination status and progress are always derived from their steps, never set by hand.
- The release moves to In progress by itself on the first tick. When every destination is done, a Release Admin marks it complete; Admins can reopen.
- Progress shows on the release page, the Runbook tab and the releases list.
- Screens stay current by refreshing about every 5 seconds while visible.
- Contributors can change any step's status and edit its notes.

### Non-goals
- Live push (websockets, SSE) or co-editing. One person drives; others watch (parent spec, decided).
- Enforcing step order or phase order.
- Owner labels on steps (Ops / ENG). The parent spec mentions them; they were never built and are out of scope.
- Notifications, automation, integrations.

### Anti-goals (failure even if it works)
- A destination or release shows complete while any step is failed or not finished.
- A refresh wipes a reason or note someone is typing.
- Two people clicking the same step silently overwrite each other.
- Ticking ~20 steps takes noticeably more effort than the spreadsheet did.

## 2. Decisions from the conversation (2026-12-05)

| Decision | Detail |
|---|---|
| One click = Done | On a not-started step the main action is **Done**; it stamps start and completion together. **Start** is a quieter secondary action for long steps others should see in progress. |
| Readers see who | Every viewer, Readers included, sees who started / completed / skipped / failed a step and when. This is a deliberate exception to the History tab's "no usernames" rule; History itself is unchanged. |
| Order not enforced | Any step can be ticked in any order. The app records what happened; it does not block it. |
| Started steps stay editable | Release Admins / Admins can still edit title and instructions of a started step. A step that has left `not_started` (or has failure history) cannot be removed. |
| Adding steps after completion | Adding a step to a completed destination makes that destination in progress again. (Release read-only rules still apply once the *release* is completed.) |
| Concurrent clicks | The second writer gets a conflict and sees "This step just changed. Showing the latest." Nothing is overwritten. |
| Refresh pauses while typing | Polling does not replace data under an open reason or notes form. |
| Progress format | Destination tabs and lists read like `EU 18/18 ✓ · AU 9/20 · US 3/20 ⚠`. Skipped counts as finished. ⚠ = a step is failed. |
| No auto-complete (option C) | Completing a release is a deliberate act. When every destination is completed, the page says "Every destination is done." and Release Admins / Admins see **Mark complete**. Only then does the release lock. Until then a mis-click or a late failure is fixed with Undo / Fail like any other step. This replaces the parent spec's automatic completion. |
| After completion | The page shows "Completed <time> by <name>." Admins see Reopen. |

## 3. Differences from the parent spec

- **No release-wide steps.** The parent spec has release-wide steps plus per-destination steps. Slice 4 copies the template's Pre-deployment and Post-deployment steps into every destination's runbook, so every step belongs to exactly one destination. Consequently: **a release can be marked complete when every destination is complete**. There is no separate release-wide checklist.
- **No automatic completion** (decision above). The parent spec's "completes automatically as part of a step transition" and "reopening never re-completes by itself" no longer apply; Mark complete is the only way to complete.
- **A destination with zero steps** counts as `not_started` and is **not** complete. A release with no destinations cannot be marked complete. (Rule: "completed" requires at least one step and all steps finished.) **[call]**
- **Owner labels** are not built (see Non-goals).

## 4. Approaches

### 4.1 Keeping screens current
- **A. Plain polling — chosen.** The release query refetches every 5 s while the browser tab is visible (TanStack Query `refetchInterval` + `refetchIntervalInBackground: false`, as the audit log already does). Simple, uses existing endpoints, and the "pause while typing" rule has one clear home on the client.
- B. Conditional polling (ETag / 304). Saves bandwidth but needs a reliable version stamp on every write path. Deferred; revisit only if load shows a need.
- C. Server push (SSE/websockets). Ruled out by the parent spec.

### 4.2 Destination status and progress
- **A. Derived on read — chosen.** Status and counts are computed from the steps with one grouped query, both for one release and for the releases list. Nothing stored, so nothing can drift.
- B. Stored counters updated on each write. Faster lists, but every write path (add, remove, status change, Deploy-step sync, destination removal) must maintain them — the drift risk the honesty principle forbids. Rejected.

The **release** status stays a stored column (parent spec), changed only inside the transaction of the event that moves it, under the existing `lock_release` row lock.

## 5. Domain

### 5.1 Step status

Values: `not_started`, `in_progress`, `done`, `skipped`, `failed`.

Allowed transitions (parent spec §3, unchanged):

| From | To |
|---|---|
| `not_started` | `in_progress`, `done`, `skipped`, `failed` |
| `in_progress` | `done`, `skipped`, `failed`, `not_started` (undo) |
| `failed` | `in_progress` (retry), `done` (fixed by hand), `skipped` |
| `done` / `skipped` | `failed` (found broken later), `in_progress` / `not_started` (undo) |

Any other pair → 409 `invalid_transition`. Same-status "transitions" are rejected too (409), so a double click can't write twice.

Rules:
- `skipped` and `failed` require a reason (1–500 chars, trimmed). Other targets reject a reason? **[call: ignore-and-not-store is unsafe; reject with 422 if a reason is sent to `done` / `in_progress` / `not_started`]**
- Fields on the step:
  - `status`, `status_reason` (reason for the current skipped/failed state; cleared on any other status)
  - `started_at`, `started_by`; `completed_at`, `completed_by` (completion = entering `done` or `skipped`)
  - `last_failure_reason`, `last_failed_at`, `last_failed_by` — set on every entry to `failed`, **never cleared** by later transitions (this is what shows "failed earlier, resolved").
- Stamping:
  - entering `in_progress`: set `started_*` if not already set; clear `completed_*`.
  - entering `done` / `skipped` from `not_started`: set `started_*` and `completed_*` to the same moment and person.
  - entering `done` / `skipped` otherwise: set `completed_*`; keep `started_*`.
  - entering `failed`: set `last_failed_*` and `last_failure_reason`; clear `completed_*`; set `started_*` if not set.
  - undo to `not_started`: clear `started_*`, `completed_*`, `status_reason`. Failure history stays.
  - undo `done`/`skipped` → `in_progress`: clear `completed_*`.
- Timestamps use the DB clock (`clock_timestamp()`), as earlier slices do for ordering.

### 5.2 Destination status (derived)
In priority order:
1. `failed_attention` — any step is `failed`.
2. `completed` — at least one step, and every step is `done` or `skipped`.
3. `in_progress` — any step has left `not_started`.
4. `not_started` — otherwise (including zero steps).

`started_at` = earliest `started_at` of its steps; `completed_at` = latest `completed_at`, only when `completed`.
Progress = (`done` + `skipped`) / total steps.

### 5.3 Release status (stored)
- `planning` → `in_progress`: automatically, in the transaction of the first step transition out of `not_started` anywhere in the release. Audited as `release.status_changed`.
- **No automatic completion.** `in_progress` → `completed` happens only through **Mark complete** (Release Admin / Admin), allowed only when the release has ≥1 destination and every destination is `completed`. Otherwise 409 `not_ready`, "Every destination must be done first." It therefore never completes while any step is `failed` or unfinished.
- Completion is stored: new `release.completed_at` and `release.completed_by`, set by Mark complete and cleared by Reopen. **[call — derived times would be wrong when Mark complete comes long after the last tick]**
- **Reopen** (Admin, reason required, from `completed` or `cancelled`): status becomes `in_progress` if any step has started (§5.4 rule), otherwise `planning`. Replaces the Slice 3 placeholder (`services/releases.py` "Slice 5" comment).
- Undoing steps never moves the release backwards: an `in_progress` release whose steps are all undone stays `in_progress`. **[call — status moves only on events]**
- Completed and cancelled releases are read-only for everything, including step statuses and notes (existing `ensure_writable`).
- **`release.row_version`:** the automatic `planning → in_progress` move does **not** bump it, matching how Slice 4 runbook writes call `_touch(..., bump_version=False)`. A Release Admin editing the summary on release night is not interrupted by ticks. Mark complete, Reopen and Cancel take `row_version` and bump it as today; they check their preconditions under the release lock, so they act on the true current state. **[call]**

### 5.4 "Started" and removal guards
- **One rule, used everywhere:** a step *has started* if its status is not `not_started` **or** it has failure history (`last_failed_at` set). **[call]**
- Removing a step that has started: refused (409 `step_started`, "This step has started, so it can't be removed."). Replaces the Slice 4 "Slice 5" comment in `services/runbooks.py`.
- Removing a destination whose runbook has any started step: refused (409 `step_started`, "This destination's runbook has started, so it can't be removed."). **[call — otherwise a click wipes release-night history from the runbook]**
- Removing a component entry, or narrowing its scope, in a way that would delete a started Deploy step: refused (409 `step_started`) with a message naming the destination. **[call, same reason]**
- Structural changes (removals, scope changes) never change the release status. **[call]**

## 6. API

All under `/api/v1/releases/{version}`. Every write takes the release lock, calls `ensure_writable`, and writes its audit event in the same transaction.

- `POST /runbook/steps/{step_id}/status` — body `{from, to, reason?}`. Permission: `UPDATE_STEPS` (Admin, Release Admin, Contributor).
  - **Concurrency by status, not row version:** `from` must equal the step's current status, else 409 `stale_row_version` ("This step just changed. Showing the latest."). A tick therefore never collides with a notes edit or a wording fix on the same step, and a double click can't write twice. Status changes do not bump `runbook_step.row_version`. **[call]**
  - Returns the updated step, the destination's derived status and progress, and the release's status, so the client needs no second request.
  - Audit: `runbook.step_status_changed` with `{from, to, reason}`; plus `release.status_changed` when the release moves `planning → in_progress`.
- `PATCH /runbook/steps/{step_id}/notes` — body `{notes_md, row_version}`. Permission `UPDATE_STEPS`, any step. Bumps the step's `row_version` (shared with title/instructions edits; stale → 409 `stale_row_version`). Audited as `runbook.step_notes_changed`. The existing step PATCH keeps its Slice 4 permissions. **[call: a separate endpoint keeps the existing permission rules intact]**
- `POST /complete` — Mark complete. Body `{row_version}`. `MANAGE_RELEASES`. Audited as `release.status_changed` (`in_progress → completed`).
- `POST /reopen` — existing; new target-status rule; clears `completed_*`.
- Read models:
  - `RunbookStepOut` gains `status`, `status_reason`, `started` / `completed` / `last_failed` blocks (`{at, by: {id, display_name}}` or null), `last_failure_reason`, and `has_started` (so the UI hides Remove without re-deriving the rule).
  - `RunbookDestinationOut` and `ReleaseDestinationOut` gain `status`, `done_count`, `total_count`, `started_at`, `completed_at`.
  - `ReleaseOut` gains `completed_at`, `completed_by`, and `can_complete` (every destination completed).
  - `ReleaseSummaryOut` (releases list) gains `destinations: [{code, status, done_count, total_count, planned_on}]` in the release's destination order.
- Error codes follow the existing ones (`stale_row_version`, `invalid_transition`, `release_read_only`); new: `step_started`, `not_ready`.
- Person names on steps are visible to every role (decision above).

## 7. Data

Migration `0009`:
- `runbook_step`: add `status` (string, check constraint on the five values, server default `not_started`), `status_reason`, `started_at`, `started_by`, `completed_at`, `completed_by`, `last_failed_at`, `last_failed_by`, `last_failure_reason`. User FKs `ON DELETE RESTRICT` (users are deactivated, not deleted).
- `release`: add `completed_at`, `completed_by` (FK `ON DELETE RESTRICT`).
- Check constraints that make bad rows impossible where cheap: reason present iff status in (`skipped`, `failed`); `completed_at` present iff status in (`done`, `skipped`).
- Index to support the grouped progress query: `(release_destination_id, status)`.
- Existing rows default to `not_started`. Downgrade drops the columns.

Merging to `main` deploys to Render and runs this migration first.

## 8. Screens

All UI work goes through the Impeccable skill and DESIGN.md. No position numbers in lists.

DESIGN.md's Step Status section supersedes the row sketch below: where they differ (the More disclosure, notes read in the row, the conflict strip, focus after a tick), DESIGN.md is the source of truth.

### Runbook tab (main surface)
```
  EU 18/18 ✓   AU 9/20   US 3/20 ⚠          ← destination tabs with progress

  ✓  Deploy Billing API            Done 21:42 · Sam                 ⋯
  ○  Run smoke tests               [Done]   Start                   ⋯
  ▶  Rebuild search index          Started 21:40 · Ana   [Done]     ⋯
  ✕  Flush CDN cache               Failed 21:45 · Ana · "403 from API"   [Retry]  ⋯
  ✓  Warm caches                   Done 21:50 · Sam · failed earlier, resolved
```
- **Done** is the single primary action per row. **Start** is a quiet secondary. A failed step offers **Retry** (→ in progress) and Done.
- **⋯** menu: Skip (reason), Fail (reason), Undo (to the previous sensible state per the transition table), Edit notes.
- Reasons are entered inline in the row, not in a modal.
- Edit-runbook mode from Slice 4 (handles, Edit/Remove, Add step) is unchanged; status actions are available outside edit mode. Remove is hidden for started steps.
- Readers see the same rows without any actions.

### Release page
- The Destinations section shows each destination's status and progress beside its planned date.
- When every destination is completed but the release isn't: a short line "Every destination is done." with **Mark complete** for Release Admins / Admins. Others see the line without the button.
- After Mark complete: "Completed 22:14 by Sam." and, for Admins, Reopen.

### Releases list
- Each row shows per-destination progress, e.g. `EU 18/18 · AU 9/20 · US —` (— = not started), and the planned dates (parent spec screen 2).

### Refresh
- The release detail query (and the runbook query) refetch every 5 s while the document is visible; the releases list every 30 s **[call — less live, fewer requests]**.
- While a reason or notes form is open in a row, that row keeps its local draft; incoming data updates other rows. If the step being edited changed underneath, saving gets the stale-row conflict message rather than overwriting.

## 9. Testing

- Backend: the full transition table (every allowed and every refused pair), stamping and clearing per rule, failure history surviving undo/resolve, reason rules, permissions per role (Reader refused), stale `from` status, `planning → in_progress` in the same transaction (and rollback when the audit write fails), no automatic completion, Mark complete preconditions and stored completed_at/by, Reopen target status, removal guards, derived destination status priority (failed beats completed), progress counts, zero-step destination, read-only after completion.
- Frontend: one-click Done, Start, Skip/Fail with reason, Undo, Retry, conflict message, refresh not clobbering an open form, progress rendering, Reader view.
- E2E: a Contributor works a destination to completion; one step fails then is fixed; when the last destination is done a Release Admin marks the release complete; an Admin reopens it.

## 10. Left to the builder

- Exact Undo target per state when the transition table allows more than one (sensible default: `done`/`skipped` → the state before; `in_progress` → `not_started`).
- Visual design of the status control, tabs and progress (Impeccable, within DESIGN.md).
- Query shape for the grouped progress (one statement for the list page).
- Whether the step status endpoint returns the whole runbook or just the changed parts (must not need a second request to show the new progress).
