# Lock Ready Releases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From Ready onwards a release's plan can't be changed until it is moved back to Planning; while In progress, one-off steps can be added and pipeline links changed.

**Architecture:** One server guard, `ensure_plan_open`, replaces `ensure_writable` on every plan write. Back to planning also accepts In progress, and Mark ready returns a started release to In progress. The page splits "manage the release" (moves, cancel, complete) from "change the plan".

**Tech Stack:** FastAPI, SQLAlchemy 2, React + TypeScript, TanStack Query, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-27-lock-ready-releases-design.md`

## Global Constraints

- No migration, new permission, new audit action or new release status.
- Refusal: 409 `release_locked`, "This release is ready. Move it back to planning to change it." / "This release is in progress. Move it back to planning to change it."
- Completed and Cancelled keep `release_read_only`.
- Guard order: release lock, read-only, locked, then `row_version`. A refused write changes nothing and audits nothing.
- Regenerate `openapi.json` and `schema.ts` if they change. No attribution lines in commits. Placeholder people only.

## Review Focus

- **First step recorded while someone clicks Back to planning on a page still showing Ready:** it must not pause the night unasked. `_start_release` bumps `row_version`, so the stale click is refused (Task 2).
- **Step edit in progress that carries an unchanged title beside a new pipeline link:** accepted; only a changed value is refused (Task 1).
- **Every step done, then paused, then marked ready:** the release is In progress and can be completed (Task 2).
- **A step undone back to the start before the pause:** nothing is recorded, so Mark ready gives Ready (Task 2).
- **An edit form open when someone else marks the release ready:** the form closes and focus isn't left on a removed element (Task 3).

---

### Task 1: The server refuses plan changes outside Planning

**Files:**
- Modify: `backend/src/release_manager/domain/releases.py`, `services/releases.py`, `services/release_components.py`, `services/runbooks.py`
- Create: `backend/tests/test_release_lock.py`
- Modify: `backend/tests/test_release_ready.py` (`test_ready_release_is_writable` asserts the old rule), plus any test that edits a Ready or In progress release only as setup

**Interfaces:**
- Produces: `domain.releases.plan_locked_message(status: ReleaseStatus) -> str`; `services.releases.ensure_plan_open(release: Release, *, live: bool = False) -> None`, which calls `ensure_writable` first and, with `live=True`, also allows In progress.

- [ ] **Step 1: Write the failing tests** in `test_release_lock.py`
  - `test_plan_write_refused(status, write)`: `ready` and `in_progress` against release PATCH; PR POST, PATCH, DELETE; destination POST, PATCH, DELETE; component POST, PUT destinations, DELETE; step DELETE; runbook order. Assert 409, `{"code": "release_locked", "message": <for the status>}`, and no new `AuditEvent` rows.
  - `test_step_add_and_edit_refused_when_ready`: step POST, and step PATCH with `pipeline_url`.
  - `test_in_progress_allows_ad_hoc_step`: 201, one `release.step_added` event.
  - `test_in_progress_allows_pipeline_url_only`: `{"pipeline_url": <url>}` is 200; so is that with the step's unchanged title; a changed `title`, `instructions_md` or `notes_md` beside it is 409 `release_locked` and the link is not saved.
  - `test_locked_before_stale`: PATCH the release with a stale `row_version` gives `release_locked`.
  - `test_notes_and_cancel_allowed(status)`: notes PATCH and cancel succeed in both.
- [ ] **Step 2: Run them.** `uv run pytest -q tests/test_release_lock.py`. Expected: the refusal tests FAIL (2xx, or `stale_row_version`).
- [ ] **Step 3: Implement.** `ensure_plan_open(release)` replaces `ensure_writable` in `releases.update`, `add_pull_request`, `update_pull_request`, `remove_pull_request`; `release_components.add`, `remove`; `runbooks.add_destination`, `set_planned_on`, `remove_destination`, `set_component_destinations`, `remove_step`, `reorder`. `add_ad_hoc_step` and `update_step` pass `live=True`; `update_step` then refuses, while In progress, any sent text field that differs from the step's. `create_release`, `step_status`, `cancel`, `_move` and PR detection keep `ensure_writable` or their own check.
- [ ] **Step 4: Run the backend suite.** Update tests that relied on editing a started release by doing the edit in Planning first. Expected: all pass, no warnings.
- [ ] **Step 5: Commit** "feat: refuse plan changes once a release is ready".

### Task 2: Pausing and resuming a started release

**Files:**
- Modify: `domain/releases.py`, `services/releases.py`, `services/step_status.py`, `services/release_email_content.py`, `services/release_emails.py`
- Test: `backend/tests/test_release_ready.py`, `test_step_status.py`, `test_release_email_content.py`, `test_release_emails_api.py`

**Interfaces:**
- Consumes: `progress.any_step_started(db, release_id) -> bool`.
- Produces: `can_return_to_planning` true for READY and IN_PROGRESS; `ReleaseFacts.started: bool = False`.

- [ ] **Step 1: Write the failing tests**
  - `test_back_to_planning_from_in_progress`: status `planning`, step status, notes and stamps unchanged, `row_version` +1, one audit event `{"from": "in_progress", "to": "planning"}`; recording a step is then 409 `release_in_planning`. Replaces `test_back_to_planning_refused_once_started`.
  - `test_mark_ready_resumes_started_release`: from Planning with a done step, status `in_progress`, one `release.marked_ready` event `{"from": "planning", "to": "in_progress"}`.
  - `test_paused_release_with_every_step_done_can_complete`: pause, mark ready, complete gives 200.
  - `test_mark_ready_after_undo_is_ready`: the only recorded step is undone before the pause; status `ready`.
  - `test_first_step_bumps_row_version`: +1 on the first recorded step, unchanged on the second; Back to planning with the old version is 409 `stale_row_version`.
  - `test_ready_again_email_says_in_progress`: with `started=True` the pill word is "In progress"; with False, "Ready".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `_move`'s `to` becomes a callable `(Session, Release) -> ReleaseStatus`. Refusal for Back to planning: "Only a ready or in progress release can go back to planning." Correct the `_start_release` docstring.
- [ ] **Step 4: Run the backend suite, ruff and mypy.** Expected: clean.
- [ ] **Step 5: Commit** "feat: move a started release back to planning and resume it".

### Task 3: The release page

**Files:**
- Modify: `frontend/src/releases/ReleasePage.tsx`, `ReleaseOverview.tsx`, `ReleaseReadiness.tsx`, `api.ts`, `frontend/src/app/base.css`
- Test: `ReleasePage.test.tsx`, `ReleaseReadiness.test.tsx`

**Interfaces:**
- Produces: `isPlanOpen(release: Release): boolean` (Planning only) in `api.ts`; `ReleaseAbilities.plan: boolean` (edit release, PRs, destinations) beside `manage` (moves, cancel, complete); `addComponents` and `removeEntry` also need `isPlanOpen`; `PausePanel({ busy, onConfirm, onDismiss, onFocusLost })` in `ReleaseReadiness.tsx`.

- [ ] **Step 1: Write the failing tests**
  - For `ready` and `in_progress`, as a Release Admin: no "Edit release" and no Edit on Components, Destinations or PRs; "Back to planning" and "Cancel release" are there; the line reads "This release is ready. Move it back to planning to change it." (or "in progress").
  - As a Contributor: "This release is ready. A Release Admin can move it back to planning to change it.", no Back to planning. As a Reader: no line. In Planning, Completed and Cancelled: no line.
  - From `in_progress`, Back to planning opens a panel with "Steps can't be recorded until this release is marked ready again. Steps already recorded are kept.", focus on "Not yet", nothing sent; Escape and "Not yet" close it and return focus to the opener; confirming sends one request, announces "Release moved back to planning." and focuses the title. From `ready` it sends at once.
  - Marking a started release ready announces "Release marked ready. It's in progress again."
  - An Edit release form open when a refresh brings `ready` closes, and focus goes to the title if it was in the form.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The line is `<p className="release-locked">`, muted body-small, directly under the facts strip. `PausePanel` shares `ReadinessPanel`'s focus, Escape and focus-lost handling: extract that shared frame rather than copy it. Panel state gains `"pause"`, shown only while `in_progress`.
- [ ] **Step 4: Run the frontend suite, eslint, prettier and build.** Update tests that edit a Ready or In progress release. Expected: clean.
- [ ] **Step 5: Commit** "feat: hide a release's edit controls once it is ready".

### Task 4: The runbook while In progress

**Files:**
- Modify: `frontend/src/releases/RunbookTab.tsx`, `RunbookStepForm.tsx`, `ReleasePage.tsx`
- Test: `RunbookTab.test.tsx`, `RunbookStepForm.test.tsx`

**Interfaces:**
- Consumes: `isPlanOpen`.
- Produces: `RunbookAbilities.change: (step) => "all" | "pipeline" | false`; `RunbookStepForm` prop `pipelineOnly?: boolean`.

- [ ] **Step 1: Write the failing tests**
  - Ready: no "Edit runbook"; Start, Done and notes are there.
  - In progress, Release Admin: "Edit runbook" shows Add step, and Edit only on an Azure DevOps Deploy step; no drag handles, no Remove. The Edit form has only "Azure DevOps Pipeline URL" and sends only `row_version` and `pipeline_url`. A `stale_row_version` or `release_locked` refusal shows in the form.
  - In progress, Contributor: "Edit runbook" shows Add step alone, with no Edit even on their own one-off step.
  - Planning is unchanged.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `add` needs `add_release_components` in Planning or In progress; `reorder` needs Planning; `change` is `"pipeline"` only while In progress, with `manage_releases` and `takesPipelineUrl(step)`.
- [ ] **Step 4: Run the frontend suite, eslint, prettier and build.** Expected: clean.
- [ ] **Step 5: Commit** "feat: keep adding steps and pipeline links open while in progress".

### Task 5: End to end and documents

**Files:**
- Create: `e2e/tests/release-lock.spec.ts`
- Modify: other specs in `e2e/tests` that edit after Mark ready; `PRODUCT.md`, `DESIGN.md`, `docs/superpowers/specs/2026-12-26-release-ready-status-design.md`

- [ ] **Step 1: Write the spec:** create a release with one destination and mark it ready: no Edit buttons, the line shows. Record a step; add a one-off step. Back to planning, confirm; the recorded step is still done. Change the branch, mark ready, status In progress, finish the steps, mark complete.
- [ ] **Step 2: Update the documents:** PRODUCT.md (Ready settles the plan), DESIGN.md (page head, the line, the panel, edit mode, runbook, step edit), and a note in the Ready spec that its "not frozen" non-goal is replaced.
- [ ] **Step 3: Run everything:** backend, frontend, regenerated API types with no diff left over, all E2E specs with `--trace off`; view the page at 1280 and 375 in Ready, In progress and the open panel.
- [ ] **Step 4: Commit** "docs: a ready release is locked" and "test: lock, pause and resume a release end to end".
