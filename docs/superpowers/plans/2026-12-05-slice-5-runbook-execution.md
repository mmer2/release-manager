# Release Manager — Slice 5: Running a Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Runbook steps can be ticked off on release night. Each step records its status, times and people; destinations derive their status and progress from their steps; the release moves to In progress on the first tick and is marked complete by a Release Admin once every destination is done. Screens refresh about every 5 seconds.

**Architecture:** This follows Slices 1–4:
- `domain/step_status.py` holds the transition table, stamping rules, the "has started" rule and messages — pure functions, no DB;
- migration `0009` adds status columns to `runbook_step` and `completed_at`/`completed_by` to `release`;
- `services/step_status.py` handles status changes and notes; `services/progress.py` derives destination status and counts with grouped queries; both lock the release row, flush and audit with `release_id`, and never commit;
- `api/runbooks.py` gains the status and notes routes; `api/releases.py` gains Mark complete; handlers commit;
- the frontend adds the status control to the Runbook tab, progress to the release page and releases list, and polling.

There are no new dependencies.

**Tech Stack:** As before (FastAPI, SQLAlchemy 2.0 sync, Alembic, Postgres 16, React 19 + TS + Vite, TanStack Query, Vitest + MSW, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-05-slice-5-runbook-execution-design.md` (approved 2026-12-05). It overrides the parent spec `docs/superpowers/specs/2026-11-27-release-manager-design.md` where they differ. Slice 5 of 6.

**Rules this plan derives (flagged for review):**
- **Audit action names follow the existing one-verb-per-event convention** instead of the design doc's generic names: `release.step_status_changed`, `release.started` (planning → in progress), `release.completed` (Mark complete). Notes edits reuse Slice 4's `release.step_updated` with a `notes_md` diff, so History already describes them.
- Undo targets (left to the builder in the spec): from `done` or `skipped` → `in_progress` if the step has a `started_at` earlier than its `completed_at`, otherwise `not_started`; from `in_progress` or `failed` → `not_started`. The UI offers one Undo; the API accepts any allowed target.

## Global Constraints

- **Branch and PR:**
  - Branch `feature/slice-5-runbook-execution` off `main`, worked in place (no worktree).
  - Open a PR; `main` requires the `backend`, `frontend`, `api-types` and `e2e` checks. PRs are squash-merged. **Merging deploys to Render and runs migration `0009` first.**
  - Before pushing more commits to an existing PR, check it is still OPEN as a separate step.
- **Commits:** `type(scope): summary`, no trailers.
- **Permissions** (existing; add none):
  - **`UPDATE_STEPS`** (Admin, Release Admin, Contributor): change any step's status; edit any step's notes.
  - **`MANAGE_RELEASES`** (Admin, Release Admin): Mark complete. Reopen stays Admin-only as today.
  - **`VIEW`:** read everything, including who changed each step.
  - Reader writes get 403 `forbidden` as elsewhere.
- **Read-only releases** (completed or cancelled) reject status and notes writes with `release_read_only`. Reuse `lock_release` and `ensure_writable`.
- **Step status values:** `not_started`, `in_progress`, `done`, `skipped`, `failed`. Words in the UI: "Not started", "In progress", "Done", "Skipped", "Failed".
- **Allowed transitions:**
  - `not_started` → `in_progress`, `done`, `skipped`, `failed`
  - `in_progress` → `done`, `skipped`, `failed`, `not_started`
  - `failed` → `in_progress`, `done`, `skipped`
  - `done` → `failed`, `in_progress`, `not_started`
  - `skipped` → `failed`, `in_progress`, `not_started`
  - Anything else, including same-status, gives 409 `invalid_transition`, `"This step can't go from <from words> to <to words>."` (lower-case words, e.g. "not started").
- **Reasons:**
  - Required for `skipped` and `failed`: trimmed, 1–500 characters, else 422 on `reason`, `"Give a reason (up to 500 characters)."` (reuse `domain/releases.REASON_MESSAGE`).
  - Sent with any other target: 422 on `reason`, `"Only a skip or a failure takes a reason."`
- **Stamping** (DB clock `clock_timestamp()`; one moment and one person per request):
  - → `in_progress`: set `started_*` if null; clear `completed_*`, `status_reason`.
  - → `done` / `skipped`: set `started_*` if null (to the same moment); set `completed_*`; `status_reason` = reason for skipped, null for done.
  - → `failed`: set `started_*` if null; clear `completed_*`; `status_reason` = reason; set `last_failed_at`, `last_failed_by`, `last_failure_reason` (overwrite each time; never cleared afterwards).
  - → `not_started`: clear `started_*`, `completed_*`, `status_reason`. Failure history stays.
- **Has started** (one rule everywhere): `status != not_started` **or** `last_failed_at is not null`.
- **Destination status** (derived, first match): `failed_attention` if any step is failed; `completed` if ≥1 step and all are done or skipped; `in_progress` if any step has started; else `not_started`. `done_count` = done + skipped; `total_count` = all steps. `started_at` = min step `started_at`; `completed_at` = max step `completed_at`, only when `completed`.
- **Release status:**
  - First successful status change in a `planning` release sets it `in_progress` in the same transaction, without bumping `release.row_version`. Audit `release.started` with `{status: {from: "planning", to: "in_progress"}}`.
  - No automatic completion, and no automatic move backwards.
  - `POST /api/v1/releases/{version}/complete` `{row_version}` (`MANAGE_RELEASES`): stale → 409 `stale_row_version` (existing release message); not `in_progress` → 409 `invalid_transition`, `"Only a release in progress can be marked complete."`; no destinations or any destination not `completed` → 409 `not_ready`, `"Every destination must be done first."` Success sets `completed`, `completed_at`, `completed_by`, bumps `row_version`, audits `release.completed` with `{status: {from: "in_progress", to: "completed"}}`.
  - Reopen (existing route): target `in_progress` if any step in the release has started, else `planning`; clears `completed_at`/`completed_by`. Replace the `# Slice 5: in_progress if any step has started` placeholder.
- **Step status route:** `POST /api/v1/releases/{version}/runbook/steps/{step_id}/status` `{from, to, reason?}` (`UPDATE_STEPS`).
  - `from` ≠ current status → 409 `stale_row_version`, `"This step just changed. Showing the latest."` (checked before the transition rule).
  - Does not bump `runbook_step.row_version`.
  - Response `StepStatusOut`: `{step: RunbookStepOut, destination: DestinationProgressOut, release: {status, row_version}}`.
  - Audit `release.step_status_changed` with `{step: <title>, destination: <name>, status: {from, to}, reason?}` (`reason` only for skipped/failed).
- **Notes route:** `PATCH /api/v1/releases/{version}/runbook/steps/{step_id}/notes` `{notes_md, row_version}` (`UPDATE_STEPS`, any step). Markdown rule and message as Slice 4. Stale → 409 `stale_row_version` with Slice 4's step message. Bumps step `row_version`. No-op → 200, no audit. Audit `release.step_updated` with the `notes_md` diff plus `{step, destination}`.
- **Removal guards** (409 `step_started`):
  - step: `"This step has started, so it can't be removed."`
  - destination: `"This destination's runbook has started, so it can't be removed."`
  - component entry removal or scope narrowing that would delete a started Deploy step: `"Deploy <component> has started in <destination>, so it can't be removed."` (first offending destination by name).
  - Structural changes never change the release status.
- **Read models:**
  - `RunbookStepOut` += `status`, `status_reason`, `started`, `completed`, `last_failed` (each `StampOut {at, by: {id, display_name}}` or null), `last_failure_reason`, `has_started`.
  - `DestinationProgressOut {id, status, done_count, total_count, started_at, completed_at}`; `RunbookDestinationOut` and `ReleaseDestinationOut` gain these fields.
  - `ReleaseOut` += `completed_at`, `completed_by: PersonOut | null`, `can_complete`.
  - `ReleaseSummaryOut` += `destinations: [{code, status, done_count, total_count, planned_on}]` in the release's destination order (`lower(destination.name)`).
- **Migration `0009`** (`down_revision="0008"`): columns per the design doc §7; check constraints `ck_runbook_step_status`, `ck_runbook_step_reason` (reason not null iff status in skipped/failed), `ck_runbook_step_completed` (completed_at not null iff status in done/skipped); index `ix_runbook_step_rd_status` on `(release_destination_id, status)`; user FKs `ON DELETE RESTRICT`. Downgrade drops all of it.
- **UI:**
  - **Impeccable for everything:** run `context --target`, read `craft-floor.md`, follow DESIGN.md. No position numbers; statuses as words.
  - **Primary action:** one **Done** per actionable row; **Start** quiet secondary; failed rows offer **Retry** and Done; the row menu holds Skip, Fail, Undo, Edit notes. Reasons are typed inline in the row.
  - **Conflict copy:** `"This step just changed. Showing the latest."`
  - **Progress:** `EU 18/18` style, `—` for not started; ⚠ marks `failed_attention`, ✓ marks `completed` (with text equivalents for screen readers).
  - **Completion copy:** `"Every destination is done."` (+ Mark complete for `MANAGE_RELEASES`); after: `"Completed <time> by <name>."`
  - **Polling:** release detail and runbook queries `refetchInterval: 5_000`, releases list `30_000`, all with `refetchIntervalInBackground: false`. An open reason or notes form keeps its draft across refetches.
  - **Screenshots:** stage every state with route interception; never write to the dev DB.

## Review Focus

1. **Double click on Done:** the second request carries `from: not_started` after the first made it `done` → 409 `stale_row_version`, one audit row only. Test: Task 2 `test_double_done_is_stale_and_audits_once`.
2. **Failed then undone:** the step is `not_started` again but keeps failure history, still counts as started, and blocks removal of itself and its destination. Test: Task 4 `test_failed_then_undone_still_counts_as_started`.
3. **Refetch while typing:** a 5-second refetch that changes another step must not wipe a half-typed reason. Test: Task 5 `keeps a typed reason across a refetch`.
4. **A failed step anywhere blocks completion:** one destination all done, another with a failed step → `can_complete` false and Mark complete 409 `not_ready`; even after the failed step is resolved, the release stays `in_progress` until Mark complete. Test: Task 3 `test_failed_step_blocks_complete_and_no_auto_complete`.
5. **Readers:** see names and times on steps but get 403 on status and notes writes; the UI shows no actions. Tests: Task 2 `test_status_role_matrix`, Task 5 `reader sees who but no actions`.

---

## File structure

```
backend/
  alembic/versions/0009_step_status.py
  src/release_manager/
    domain/step_status.py           # StepStatus, DestinationStatus, transitions, stamping plan, has_started, messages
    domain/audit_actions.py         # + RELEASE_STEP_STATUS_CHANGED, RELEASE_STARTED, RELEASE_COMPLETED
    models/runbook.py  models/release.py
    services/step_status.py         # change_status, update_notes, release start
    services/progress.py            # destination progress, release can_complete, list summaries
    services/runbooks.py  services/release_components.py  services/releases.py   # guards, reopen, complete
    api/runbooks.py  api/releases.py  api/schemas/runbooks.py  api/schemas/releases.py
  tests/test_step_status_domain.py  tests/test_step_status.py  tests/test_release_progress.py  tests/test_started_guards.py
frontend/src/
  releases/{RunbookTab.tsx, StepStatusControl.tsx, StepNotesForm.tsx, DestinationProgress.tsx, ReleaseCompletion.tsx, api.ts, …tests}
  releases/{ReleasesPage.tsx, ReleaseDestinations.tsx}
  admin/audit/describe.ts
e2e/tests/release-night.spec.ts
```

---

### Task 1: Step status schema and rules

**Files:**
- Create: `domain/step_status.py`, `alembic/versions/0009_step_status.py`
- Modify: `models/runbook.py`, `models/release.py`
- Test: `tests/test_step_status_domain.py`, `tests/test_runbook_schema.py`

**Interfaces:**
- **`domain.step_status`:**
  - `class StepStatus(StrEnum)`: NOT_STARTED, IN_PROGRESS, DONE, SKIPPED, FAILED (values as Global Constraints).
  - `class DestinationStatus(StrEnum)`: NOT_STARTED, IN_PROGRESS, FAILED_ATTENTION, COMPLETED.
  - `ALLOWED: Mapping[StepStatus, frozenset[StepStatus]]`; `can_move(frm, to) -> bool`.
  - `status_words(s: StepStatus) -> str` ("not started", …).
  - `transition_message(frm, to) -> str`; `REASON_NOT_ALLOWED_MESSAGE`; `STALE_STATUS_MESSAGE`; `STEP_STARTED_MESSAGE`; `DESTINATION_STARTED_MESSAGE`; `deploy_step_started_message(component, destination) -> str`; `NOT_READY_MESSAGE`; `COMPLETE_TRANSITION_MESSAGE` — exact copy from Global Constraints.
  - `needs_reason(to) -> bool`.
  - `@dataclass(frozen=True) class Stamp: set_started: bool; clear_started: bool; set_completed: bool; clear_completed: bool; set_failed: bool` and `stamping(to: StepStatus, *, has_started_at: bool) -> Stamp` encoding the stamping rules.
  - `has_started(status: StepStatus, last_failed_at: datetime | None) -> bool`.
  - `destination_status(counts: Mapping[StepStatus, int], total: int, any_started: bool) -> DestinationStatus`.
  - `undo_target(status, started_at, completed_at) -> StepStatus` (rule in the header).
- **Models:** `RunbookStep` gains the columns; `Release` gains `completed_at`, `completed_by`. Constraint and index names per Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - `test_allowed_transitions_table` (parametrised over all 25 pairs; exactly the listed ones allowed, same-status refused);
  - `test_transition_message_words` (`can_move` false for done→done; message `"This step can't go from done to done."`);
  - `test_needs_reason_only_skip_and_fail`;
  - `test_stamping_rules` (one case per target, with and without an existing start);
  - `test_has_started` (not_started without failure → False; not_started with failure → True; each other status → True);
  - `test_destination_status_priority` (failed beats all-finished counts; zero steps → not_started; all done/skipped → completed);
  - `test_undo_target`;
  - in `test_runbook_schema.py`: `test_step_status_defaults_not_started`, `test_step_status_check_constraints` (bad status; skipped without reason; done without completed_at — each raises IntegrityError), `test_release_completed_columns_nullable`; the ORM-vs-migrations test stays green.
- [ ] **Step 2: Run** `cd backend && uv run pytest tests/test_step_status_domain.py tests/test_runbook_schema.py -q`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the domain module, models and migration `0009`.
- [ ] **Step 4: Run** the full suite, ruff, `mypy src`, `alembic check`, and upgrade → downgrade → upgrade on the dev DB. Expected: pass.
- [ ] **Step 5: Commit** `feat(runbooks): step status schema and rules`

### Task 2: Status changes and notes API

**Files:**
- Create: `services/step_status.py`, `services/progress.py` (only `destination_progress` here)
- Modify: `api/runbooks.py`, `api/schemas/runbooks.py`, `domain/audit_actions.py`, `services/runbooks.py` (step rows carry the new fields and people), `tests/test_audit_coverage.py`
- Test: `tests/test_step_status.py`

**Interfaces:**
- Consumes: Task 1's `domain.step_status`.
- **`services.step_status`:**
  - `change_status(db, actor, version, step_id, *, frm: StepStatus, to: StepStatus, reason: str | None) -> StatusChange` where `@dataclass class StatusChange: step_row: StepRow; progress: DestinationProgress; release: Release`.
  - `update_notes(db, actor, version, step_id, *, notes_md: str, row_version: int) -> StepRow`.
  - Order of checks in `change_status`: lock release → `ensure_writable` → locked step (404) → `frm` vs current (stale) → `can_move` (invalid_transition) → reason rules (422) → stamp → release start → audit.
- **`services.progress`:** `@dataclass class DestinationProgress: id; status: DestinationStatus; done_count: int; total_count: int; started_at; completed_at` and `destination_progress(db, rd_ids: Sequence[UUID]) -> dict[UUID, DestinationProgress]` — one grouped query.
- **Schemas:** `StepStatusRequest {from_: StepStatus (alias "from"), to, reason: str | None}`, `StepNotesRequest {notes_md, row_version}`, `StampOut`, `DestinationProgressOut`, `StepStatusOut`; `RunbookStepOut` gains the fields in Global Constraints.
- **Audit constants:** `RELEASE_STEP_STATUS_CHANGED = "release.step_status_changed"`, `RELEASE_STARTED = "release.started"`, `RELEASE_COMPLETED = "release.completed"`.

- [ ] **Step 1: Write the failing tests:**
  - `test_done_from_not_started_stamps_start_and_completion_together` (same `at` and `by`);
  - `test_start_then_done_keeps_start`;
  - `test_skip_and_fail_require_reason` (422 on `reason`, exact message);
  - `test_reason_refused_for_done` (422, `"Only a skip or a failure takes a reason."`);
  - `test_fail_records_history_and_resolve_keeps_it` (fail → retry → done: `last_failed_*` intact, `status_reason` null);
  - `test_undo_to_not_started_clears_stamps_keeps_failure`;
  - `test_invalid_transition_409` (skipped → done is not in the table → 409 `invalid_transition`, `"This step can't go from skipped to done."`);
  - `test_double_done_is_stale_and_audits_once`;
  - `test_status_does_not_bump_step_row_version` (a notes save with the earlier `row_version` still succeeds);
  - `test_first_tick_starts_release_without_bumping_row_version` (audit `release.started`; later ticks add no second `release.started`);
  - `test_status_on_read_only_release_409`;
  - `test_status_role_matrix` (Admin, Release Admin, Contributor allowed; Reader 403);
  - `test_contributor_edits_notes_on_any_step`; `test_notes_stale_409`; `test_notes_noop_no_audit`;
  - `test_status_response_carries_progress_and_release` (counts update; release status/row_version present);
  - `test_runbook_read_shows_people_to_reader`;
  - audit-coverage cases for both routes.
- [ ] **Step 2: Run** `uv run pytest tests/test_step_status.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** services, routes and schemas.
- [ ] **Step 4: Run** the full suite and gates; regenerate the API types (`release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `npm run gen:api` in `frontend`).
- [ ] **Step 5: Commit** `feat(runbooks): step status and notes API`

### Task 3: Progress, Mark complete and Reopen

**Files:**
- Modify: `services/progress.py`, `services/releases.py` (`list_releases`, `detail`, `reopen`, new `complete`), `api/releases.py`, `api/schemas/releases.py`, `api/schemas/runbooks.py`, `services/runbooks.py` (`get_runbook` attaches progress), `tests/test_audit_coverage.py`
- Test: `tests/test_release_progress.py`

**Interfaces:**
- Consumes: Task 2's `destination_progress`.
- `progress.release_summaries(db, release_ids) -> dict[UUID, list[DestinationSummary]]` (`DestinationSummary {code, status, done_count, total_count, planned_on}`), one statement for the list page.
- `progress.can_complete(db, release_id) -> bool`.
- `progress.any_step_started(db, release_id) -> bool` (used by reopen).
- `releases.complete(db, actor, version, *, row_version: int) -> Release`.
- `ReleaseOut`, `ReleaseDestinationOut`, `RunbookDestinationOut`, `ReleaseSummaryOut` gain the fields in Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - `test_destination_progress_counts_skipped_as_finished`;
  - `test_zero_step_destination_is_not_started_and_blocks_complete`;
  - `test_failed_step_blocks_complete_and_no_auto_complete`;
  - `test_complete_sets_completed_at_by_and_locks` (later status change → `release_read_only`);
  - `test_complete_requires_in_progress` (planning → 409 `invalid_transition`, exact message);
  - `test_complete_stale_row_version_409`;
  - `test_complete_role_matrix` (Contributor and Reader 403);
  - `test_reopen_goes_to_in_progress_when_any_step_started` and `..._planning_when_none_started` (failure history alone counts as started); reopen clears `completed_*`;
  - `test_reopen_cancelled_release_with_started_steps_is_in_progress`;
  - `test_releases_list_shows_destination_progress_in_name_order`;
  - `test_release_detail_can_complete_flag`;
  - audit-coverage case for `/complete`.
- [ ] **Step 2: Run** `uv run pytest tests/test_release_progress.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates; regenerate the API types.
- [ ] **Step 5: Commit** `feat(releases): progress, mark complete and reopen rule`

### Task 4: Started-step removal guards

**Files:**
- Modify: `services/runbooks.py` (`remove_step`, `remove_destination`, `_change_scope` / `remove_deploy_steps`), `services/release_components.py` (`remove`)
- Test: `tests/test_started_guards.py`

**Interfaces:**
- Consumes: `domain.step_status.has_started` and the guard messages.
- `runbooks.ensure_not_started(steps: Sequence[RunbookStep], message: str) -> None` raising `Conflict(code="step_started")` — the one helper all four call sites use. Remove the Slice 4 `# Slice 5: refuse when any of its steps has started` comment.

- [ ] **Step 1: Write the failing tests:**
  - `test_remove_started_step_409`;
  - `test_remove_destination_with_started_step_409`;
  - `test_remove_component_with_started_deploy_step_409` (message names component and destination);
  - `test_narrow_scope_over_started_deploy_step_409` (and the widening/narrowing of untouched destinations still works when no started step is affected);
  - `test_failed_then_undone_still_counts_as_started`;
  - `test_unstarted_removals_still_work_and_do_not_change_release_status` (in a release that is `in_progress`).
- [ ] **Step 2: Run** `uv run pytest tests/test_started_guards.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates.
- [ ] **Step 5: Commit** `feat(runbooks): started steps can't be removed`

### Task 5: Runbook tab — ticking steps (Impeccable)

**Files:**
- Create: `releases/StepStatusControl.tsx`, `releases/StepNotesForm.tsx`, `releases/DestinationProgress.tsx`, tests beside them
- Modify: `releases/RunbookTab.tsx`, `releases/api.ts`, `app/base.css`, `DESIGN.md`
- Test: `releases/StepStatusControl.test.tsx`, `releases/RunbookTab.test.tsx`

**Interfaces:**
- Consumes: Task 2's routes and `StepStatusOut`; Task 3's destination progress fields; Task 4's `has_started`.
- `api.ts`: `useChangeStepStatus(version)` (mutation; on success writes the returned step, destination progress and release status into the runbook and release caches; on 409 `stale_row_version` shows the conflict copy and refetches), `useUpdateStepNotes(version)`. `useRunbook` and `useRelease` get `refetchInterval: 5_000`, `refetchIntervalInBackground: false`.
- `<DestinationProgress progress={DestinationProgressOut} code={string} />` — the `EU 18/18 ✓` token, reused by Task 6.

- [ ] **Step 1: Write the failing tests:**
  - `one click Done on a not-started step` (sends `{from:"not_started", to:"done"}`; row shows "Done <time> · <name>");
  - `Start then Done`;
  - `Skip and Fail ask for a reason inline` (empty reason shows the 422 message);
  - `failed row offers Retry and Done and keeps "failed earlier, resolved" after`;
  - `Undo uses the undo target`;
  - `conflict shows "This step just changed. Showing the latest."`;
  - `keeps a typed reason across a refetch`;
  - `contributor edits notes on a template step`;
  - `reader sees who but no actions`;
  - `Remove hidden for started steps in edit mode`;
  - `destination tabs show progress, ⚠ and ✓ with text equivalents`;
  - `read-only release shows statuses without actions`.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/releases`. Expected: FAIL.
- [ ] **Step 3: Implement** with Impeccable; capture screenshots of each row state at 1024 and 1440 with route interception.
- [ ] **Step 4: Run** vitest, typecheck, lint, prettier. Expected: pass.
- [ ] **Step 5: Commit** `feat(web): tick runbook steps`

### Task 6: Progress on the release page and list; completion (Impeccable)

**Files:**
- Create: `releases/ReleaseCompletion.tsx` + test
- Modify: `releases/ReleaseDestinations.tsx`, `releases/ReleasePage.tsx`, `releases/ReleasesPage.tsx`, `releases/api.ts` (`useCompleteRelease`; `useReleases` polls every 30 s), `admin/audit/describe.ts`, `DESIGN.md`
- Test: `releases/ReleasePage.test.tsx`, `releases/ReleasesPage.test.tsx`, `admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `<DestinationProgress>` (Task 5); Task 3's `can_complete`, `completed_at`, `completed_by`, list `destinations`.

- [ ] **Step 1: Write the failing tests:**
  - `destinations section shows status and progress beside the planned date`;
  - `"Every destination is done." with Mark complete for a Release Admin only`;
  - `Mark complete then "Completed <time> by <name>." and Reopen for Admins`;
  - `no Mark complete while a step is failed`;
  - `releases list shows per-destination progress and planned dates, "—" when not started`;
  - History / audit sentences for `release.step_status_changed` (each target, with reason), `release.started`, `release.completed` — no usernames in History.
- [ ] **Step 2: Run** `npx vitest run src/releases src/admin`. Expected: FAIL.
- [ ] **Step 3: Implement** with Impeccable; screenshots as Task 5.
- [ ] **Step 4: Run** vitest, typecheck, lint, prettier.
- [ ] **Step 5: Commit** `feat(web): release progress and mark complete`

### Task 7: E2E — release night

**Files:**
- Create: `e2e/tests/release-night.spec.ts`

- [ ] **Step 1: Write the test** `a contributor works a release to completion`: an Admin seeds a release with two uniquely named destinations and one component; a Contributor ticks every step in the first destination (one via Start → Done, one Skip with a reason); fails one step in the second, retries and completes it; sees `"Every destination is done."` without Mark complete; a Release Admin marks it complete and sees `"Completed"`; status buttons are gone; an Admin reopens with a reason and the release is In progress. Clean up in `finally`, as `runbooks.spec.ts` does; wait for sign-out before signing in again, as `catalogues.spec.ts` does.
- [ ] **Step 2: Run** `./scripts/e2e.sh` once (single copy; memory-heavy). Expected: all specs pass. Afterwards check the dev backend answers `curl localhost:8000/readyz`.
- [ ] **Step 3: Commit** `test(e2e): release night`
