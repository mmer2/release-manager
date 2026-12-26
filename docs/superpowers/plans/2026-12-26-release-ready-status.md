# Ready Status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A release has a Ready status between Planning and In progress, set by a person who manages releases, and no runbook step can be recorded before it.

**Architecture:** `ready` joins `ReleaseStatus` and the database check (migration 0020). Two new routes move a release Planning → Ready and back, following the `complete` route's lock, `row_version` and audit pattern. `change_status` refuses steps in Planning and starts the release from Ready. On the page, the one "may record and write notes" flag is split in two, and the page head gains Mark ready and Back to planning.

**Tech Stack:** FastAPI (sync), SQLAlchemy 2, Alembic, PostgreSQL; React + TypeScript, TanStack Query, Vitest + MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-release-ready-status-design.md` (approved 2026-12-26)

## Global Constraints

- **One PR.** The server gate without the page changes would show step buttons that always fail.
- **Branch:** plain feature branch `feat/release-ready-status` off `origin/main`, no worktree. `fix/hide-server-header` is already merged (PR 73), so don't build on it.
- **Migration:** `0020`, `down_revision = "0019"`. Never edit an existing revision.
- **Permissions:** both new routes need `MANAGE_RELEASES`. Recording steps stays `UPDATE_STEPS`.
- **Refusals** (existing error envelope, all 409): `release_in_planning` "Steps can be recorded once this release is marked ready."; `stale_row_version` (existing `_stale()`); `invalid_transition`.
- **Audit:** exactly one event per move: `release.marked_ready`, `release.returned_to_planning`, each with `{"status": {"from", "to"}}`. History: "Release 2523 marked ready", "Release 2523 moved back to planning".
- **Pill:** Ready is ink text on white (`--panel`) with an ink outline. Yellow stays In progress only.
- **Not blocked in Planning:** reading, adding, editing, ordering steps, notes, pipeline links. Contents aren't frozen once Ready.
- Frontend design and build work goes through the `impeccable` skill. No position or sequence numbers in the UI.
- Test data uses placeholders only (`sam.okafor`, `example-org/example-repo`).
- Leave the working tree's unrelated changes alone (`frontend/.gitignore`, `.impeccable/`, `.superpowers/`, `Claude outputs/`, the workspace file): stage files by name.
- **Commands.** Backend, from `backend/`: `.venv/Scripts/pytest.exe -W error <path> -q`, `.venv/Scripts/ruff.exe check .`, `.venv/Scripts/ruff.exe format --check .`, `.venv/Scripts/mypy.exe src`. Frontend, from `frontend/`: `npx vitest run <path>`, `npm run -s lint`, `npm run -s typecheck`.

## Review Focus

1. Someone presses Back to planning just as the first step is recorded. Starting a release doesn't bump `row_version`, so the request isn't stale; it must still be refused, leaving the release In progress. Task 2, `test_back_to_planning_refused_once_started`.
2. A release goes back to Planning while someone has a Skip/Fail reason form open: the form closes and the caption explains why. An open notes form keeps its draft. Task 6, `drops a reason form but keeps a notes draft when the release returns to planning`.
3. Two people press Mark ready together: the second gets a message that stays on screen after the refetch removes the button, and only one audit event is written. Task 2, `test_mark_ready_twice_audits_once`; Task 5, `keeps the refusal after the button goes`.
4. PRs that GitHub hasn't checked (`null`) or can't check (`unknown`) are never reported as unmerged; a closed PR is. Task 5, `counts only PRs GitHub reports as not merged`.
5. A cancelled release that was Ready is reopened: it returns to Planning, not Ready, and its steps are refused again. Task 3, `test_reopened_unstarted_release_needs_marking_ready_again`.

---

### Task 1: The `ready` status and migration 0020

**Files:**
- Create: `backend/alembic/versions/0020_release_ready_status.py`, `backend/tests/test_release_ready_migration.py`
- Modify: `backend/src/release_manager/domain/releases.py`
- Test: also `backend/tests/test_release_schema.py` (`test_transitions`)

**Interfaces:**
- Produces: `ReleaseStatus.READY = "ready"`, declared between `PLANNING` and `IN_PROGRESS`; `can_mark_ready(status: ReleaseStatus) -> bool` (Planning only); `can_return_to_planning(status: ReleaseStatus) -> bool` (Ready only). `READ_ONLY` is unchanged. The model's check constraint is built from the enum, so it needs no edit.

- [ ] **Step 1: Create the branch, and commit the spec and this plan**

  Commit `175c1b6` (PRODUCT.md catch-up) was made on the old branch after PR 73's head and isn't on `main`. Bring it along, since Task 7 edits the same file.

```bash
git fetch origin
git switch -c feat/release-ready-status origin/main
git cherry-pick 175c1b6
git add docs/superpowers/specs/2026-12-26-release-ready-status-design.md docs/superpowers/plans/2026-12-26-release-ready-status.md
git commit -m "docs: spec and plan for the Ready status"
```

- [ ] **Step 2: Write the failing tests**

  In `test_transitions`: the enum order becomes `["planning", "ready", "in_progress", "completed", "cancelled"]`; the expected `(can_cancel, can_reopen)` map gains `ReleaseStatus.READY: (True, False)`; and add:

```python
assert [s for s in ReleaseStatus if can_mark_ready(s)] == [ReleaseStatus.PLANNING]
assert [s for s in ReleaseStatus if can_return_to_planning(s)] == [ReleaseStatus.READY]
```

  In `test_release_ready_migration.py`, use the scratch-database fixture pattern of `test_pr_detection_migration.py` (its own database suffix, `_release_ready_migration`):
  - `test_migration_0020_allows_ready`: at `0019`, updating a release to `ready` raises `IntegrityError`; after upgrading to `0020` it succeeds; status `nonsense` is still refused.
  - `test_migration_0020_downgrade_moves_ready_to_planning`: at `0020`, seed one release of each of the five statuses; downgrade to `0019`; the Ready one reads `planning`, the other four are unchanged, and setting `ready` is refused again.

- [ ] **Step 3: Run them and see them fail**

  Run: `.venv/Scripts/pytest.exe -W error tests/test_release_schema.py tests/test_release_ready_migration.py -q`
  Expected: FAIL (`can_mark_ready` can't be imported; revision `0020` not found)

- [ ] **Step 4: Add the enum member, the two functions and the migration**

  The migration drops and recreates `ck_release_status` with literal values (don't import the enum: a revision must not change when the code does). The downgrade runs `UPDATE release SET status = 'planning' WHERE status = 'ready'` before narrowing the check. Its docstring says the previous app version can't read `ready`, so an app rollback needs the downgrade first.

- [ ] **Step 5: Run the same tests**: PASS. Also run `tests/test_schema.py`: PASS.

- [ ] **Step 6: Commit** `feat(releases): add the ready status and migration 0020`

---

### Task 2: Mark ready and Back to planning routes

**Files:**
- Modify: `backend/src/release_manager/services/releases.py`, `api/releases.py`, `api/schemas/releases.py`, `domain/audit_actions.py`
- Test: `backend/tests/test_release_ready.py` (new), `test_audit_coverage.py`, `test_releases.py` (role matrix)

**Interfaces:**
- Consumes: `can_mark_ready`, `can_return_to_planning` (Task 1)
- Produces:
  - `POST /api/v1/releases/{version}/ready` and `POST /api/v1/releases/{version}/planning`, body `ReadinessRequest {row_version: int}` (`extra="forbid"`), returning `ReleaseOut`
  - `releases.mark_ready(db, actor, version, *, row_version: int) -> Release` and `releases.return_to_planning(db, actor, version, *, row_version: int) -> Release`
  - `RELEASE_MARKED_READY = "release.marked_ready"`, `RELEASE_RETURNED_TO_PLANNING = "release.returned_to_planning"`
  - `invalid_transition` messages: "Only a release in planning can be marked ready." and "Only a ready release can go back to planning."

- [ ] **Step 1: Write the failing tests** in `test_release_ready.py`, with the helper style of `test_step_status.py`:
  - `test_mark_ready`: 200, status `ready`, `row_version` up by one; one audit event with changes `{"status": {"from": "planning", "to": "ready"}}` and the release's `release_id`.
  - `test_back_to_planning`: the same in reverse with `release.returned_to_planning`.
  - `test_mark_ready_refused_from_other_statuses`, parametrized over `ready`, `in_progress`, `completed`, `cancelled`: 409 `invalid_transition` with the message above, status unchanged, no audit event.
  - `test_back_to_planning_refused_from_other_statuses`, over `planning`, `in_progress`, `completed`, `cancelled`: likewise.
  - `test_stale_row_version_refused`, over both routes: 409 `stale_row_version`, nothing written.
  - `test_mark_ready_twice_audits_once`: the second request sends the fresh `row_version`; 409 `invalid_transition`; one audit event in all.
  - `test_back_to_planning_refused_once_started`: seed a Ready release, read its `row_version`, set its status to `in_progress` in the database without bumping it, then post `/planning` with that `row_version`: 409 `invalid_transition`, still `in_progress`.
  - `test_cancel_from_ready`: 200, status `cancelled`.
  - `test_ready_release_is_writable`: PATCH `summary_md` on a Ready release: 200, still `ready`.

  In `test_release_role_matrix` add `("mark-ready", "POST", "{v}/ready", {}, "planning", …)` and `("back-to-planning", "POST", "{v}/planning", {}, "ready", …)`, both `{Role.RELEASE_ADMIN: 200, Role.ADMIN: 200}`, and add both names to the set that gets `row_version`.

  In `test_audit_coverage.py` add `RouteCase`s `mark-release-ready` (on `ctx.release`) and `return-release-to-planning`. The second needs a new seeded release with status `ready`: call it `marked_ready_release`, version `0.6.0` (`ready_release` there already means "ready to complete").

- [ ] **Step 2: Run them and see them fail**

  Run: `.venv/Scripts/pytest.exe -W error tests/test_release_ready.py tests/test_releases.py tests/test_audit_coverage.py -q`
  Expected: FAIL with 404s and the uncovered-template assertion

- [ ] **Step 3: Implement.** Follow `complete`: `lock_release`, then `row_version`, then the transition check, then `_touch(bump_version=True)` and `_record`. Both moves share one private helper, so the order of checks can't drift between them.

- [ ] **Step 4: Run the same tests**: PASS

- [ ] **Step 5: Commit** `feat(releases): mark a release ready or move it back to planning`

---

### Task 3: Hold runbook steps until Ready

**Files:**
- Modify: `backend/src/release_manager/services/step_status.py`, `domain/step_status.py`
- Test: `backend/tests/test_step_status.py`, `test_release_progress.py`, `test_started_guards.py`, `test_release_ready.py`

**Interfaces:**
- Produces: `RELEASE_IN_PLANNING_MESSAGE = "Steps can be recorded once this release is marked ready."` in `domain/step_status.py`; 409 code `release_in_planning` from `POST …/runbook/steps/{step_id}/status`. The first step recorded on a Ready release starts it (`release.started`, from `ready`), still without bumping `row_version`.

- [ ] **Step 1: Move existing fixtures to a Ready release.** In `test_step_status.py` and `test_release_progress.py`, `_make_release` defaults to `status="ready"`; in `test_started_guards.py`, `World` seeds `ready`. Then:
  - `test_first_tick_starts_release_without_bumping_row_version` expects `{"from": "ready", "to": "in_progress"}`.
  - `test_contributor_edits_notes_on_any_step` passes `status="planning"` explicitly: it now also proves notes work in Planning.
  - `test_complete_requires_in_progress` adds `"ready"` to its parameters.

- [ ] **Step 2: Write the failing tests**
  - `test_step_status.py::test_status_refused_in_planning`, over moves to `in_progress`, `done`, `skipped` (with a reason) and `failed` (with a reason): 409 with exactly `{"code": "release_in_planning", "message": "Steps can be recorded once this release is marked ready."}`; the step is still `not_started` with no stamps; the release is still `planning`; no `release.step_status_changed` or `release.started` event.
  - `test_release_ready.py::test_reopened_unstarted_release_needs_marking_ready_again`: Ready → cancel → reopen gives `planning`; a tick gets `release_in_planning`; after `/ready` the same tick gets 200 and the release is `in_progress`.

- [ ] **Step 3: Run them and see them fail**

  Run: `.venv/Scripts/pytest.exe -W error tests/test_step_status.py tests/test_release_progress.py tests/test_started_guards.py tests/test_release_ready.py -q`
  Expected: the two new tests FAIL (200, not 409), and so does the first-tick test (the release stays `ready`)

- [ ] **Step 4: Implement.** In `change_status`, refuse Planning straight after `ensure_writable`, before the step is looked up. `_start_release` acts only on Ready. `update_notes` is unchanged. Update the docstrings that say "planning release".

- [ ] **Step 5: Run the whole backend suite and linters**: `.venv/Scripts/pytest.exe -W error -q`, ruff check, ruff format check, mypy. Expected: all pass

- [ ] **Step 6: Commit** `feat(runbook): refuse steps until a release is marked ready`

---

### Task 4: Client types, pill and history wording

**Files:**
- Regenerate: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts`
- Modify: `frontend/src/releases/api.ts`, `frontend/src/app/StatusPill.tsx`, `frontend/src/app/base.css`, `frontend/src/admin/audit/describe.ts`
- Test: `frontend/src/releases/ReleasesPage.test.tsx`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: the routes and `ReadinessRequest` (Task 2)
- Produces: `STATUS_LABEL.ready = "Ready"`; new `PillTone` `"ready"`, with `RELEASE_STATUS_TONE.ready = "ready"`; `useMarkReady(version)` and `useReturnToPlanning(version)`, both `useReleaseWrite<{ row_version: number }, Release>`, posting to `/ready` and `/planning`

- [ ] **Step 1: Regenerate the client**

```bash
cd backend && .venv/Scripts/release-manager export-openapi --output ../frontend/src/api/openapi.json
cd ../frontend && npm run -s gen:api
```

  `npm run -s typecheck` now fails: both `Record<ReleaseStatus, …>` maps lack `ready`.

- [ ] **Step 2: Write the failing tests**
  - Releases list: a release with status `ready` shows a `.status-pill` reading "Ready" with `data-tone="ready"`.
  - `describe`: `release.marked_ready` → "Release 1.4.0 marked ready"; `release.returned_to_planning` → "Release 1.4.0 moved back to planning"; both with `changes: []`.

- [ ] **Step 3: Run them and see them fail**: `npx vitest run src/releases/ReleasesPage.test.tsx src/admin/audit/AuditLogPage.test.tsx`

- [ ] **Step 4: Implement.** `.status-pill[data-tone="ready"]`: `color: var(--ink)`, `background: var(--panel)`, `border-color: var(--ink)`.

- [ ] **Step 5: Run the same tests and `npm run -s typecheck`**: PASS

- [ ] **Step 6: Commit** `feat(web): show the Ready status and its history`

---

### Task 5: Mark ready and Back to planning on the release page

**Files:**
- Create: `frontend/src/releases/ReleaseReadiness.tsx` (buttons, flag panel, refusal), `frontend/src/releases/ReleaseReadiness.test.tsx`
- Modify: `frontend/src/releases/ReleasePage.tsx`, `frontend/src/app/base.css` if the layout needs it

**Interfaces:**
- Consumes: `useMarkReady`, `useReturnToPlanning` (Task 4); `HELD_REASON`; the page's `held`, `notices`, `titleRef` and `Panel` state
- Produces: `readinessFlags(release: Release): string[]`, exported from `ReleaseReadiness.tsx`; `Panel` gains `"ready"`

- [ ] **Step 1: Load the `impeccable` skill** for this task and the next.

- [ ] **Step 2: Write the failing tests**

  `readinessFlags`, in this order and only those that apply: "No components have been added.", "No destinations have been added.", "2 PRs aren't merged." (one: "1 PR isn't merged.").
  - `counts only PRs GitHub reports as not merged`: `open` and `closed` count; `merged`, `unknown` and `null` don't.

  On the page (render `ReleasePage`, fixtures as in `ReleasePage.test.tsx`):
  - Planning with `manage_releases`: "Mark ready" (`btn-primary`) beside a quiet "Edit release"; no "Back to planning". A contributor and a reader see neither.
  - Ready with `manage_releases`: a quiet "Back to planning", no "Mark ready". In progress, completed and cancelled: neither.
  - Nothing to flag: one click posts `{ row_version }` to `/ready`; the notice reads "Release marked ready."; focus is on the page title; the pill reads "Ready".
  - Flags: the click posts nothing and opens a region named "Mark ready" listing them; the head button has `aria-expanded="true"`. The panel's "Mark ready" posts. "Not yet" and Escape close it and return focus to the head button.
  - Back to planning: posts at once, no reason asked; notice "Release moved back to planning."; focus on the title.
  - Held: with unsaved changes in Edit release, "Mark ready" and "Back to planning" are `aria-disabled`, described by "Save or cancel your changes first.", and post nothing.
  - `keeps the refusal after the button goes`: `/ready` answers 409 `invalid_transition` and the refetch returns a Ready release: the server's message is still shown in an alert, which has focus.
  - A stale refusal offers Reload, which clears it and refetches.

- [ ] **Step 3: Run them and see them fail**: `npx vitest run src/releases/ReleaseReadiness.test.tsx`

- [ ] **Step 4: Implement.** The page owns both mutations, as it owns `complete`, so a refusal outlives the button that caused it. Reuse the alert and focus behaviour of `ReleaseCompletion`. The flag list is read from the live release. If its last flag clears while the panel is open, or the release leaves Planning, the panel closes, and focus that was inside it goes to the head button, or to the title when that button is gone. Opening this panel closes Edit release and the reverse; Edit can't be dirty then, because a dirty draft holds the button.

- [ ] **Step 5: Run the test file and `src/releases/ReleasePage.test.tsx`**: PASS. Existing tests on Planning releases may need "Mark ready" added to their expected controls; change nothing else in them.

- [ ] **Step 6: Commit** `feat(web): mark a release ready from its page`

---

### Task 6: The runbook in Planning

**Files:**
- Modify: `frontend/src/releases/ReleasePage.tsx`, `RunbookTab.tsx`, `StepStatusControl.tsx`, `frontend/src/app/base.css`
- Test: `frontend/src/releases/RunbookTab.test.tsx`

**Interfaces:**
- Produces: `RunbookAbilities.tick` is replaced by `record: boolean` (`update_steps`, writable, not Planning) and `notes: boolean` (`update_steps`, writable). `useStepStatusControl` takes `canRecord` and `canWriteNotes` in place of `canTick`.

- [ ] **Step 1: Write the failing tests** in "Runbook execution", whose existing tests move to a `ready` release fixture:
  - Planning, with `update_steps`: "Steps can be recorded once this release is marked ready." appears once, above the destination tabs; no Start or Done on any row; More holds only "Add notes" (or "Edit notes"), and saving notes works.
  - Planning, reader: no caption and no row actions.
  - Planning, no destinations: only the existing empty state, no caption.
  - Ready: no caption; Start, Done, Skip and Fail as today.
  - `picks up ready on refresh`: the served release turns Ready and the next poll brings the buttons and removes the caption.
  - `drops a reason form but keeps a notes draft when the release returns to planning`: with a Skip form open on one row and a half-typed note on another, the served release turns Planning; after the poll the Skip form is gone and the note's text is still there.
  - A tick refused with `release_in_planning` shows the server's message in the row after the buttons go.

- [ ] **Step 2: Run them and see them fail**: `npx vitest run src/releases/RunbookTab.test.tsx`

- [ ] **Step 3: Implement.** `useStepStatusControl` returns no actions only when both abilities are false. Without `canRecord`, More leaves out Skip, Fail and Undo, and an open reason form isn't rendered. Rows keep their action width (`reserveActions`) while either ability is true, so pills stay in one column. If the form that closes held focus, move it to that row's More button.

- [ ] **Step 4: Run all frontend checks**: `npx vitest run`, `npm run -s lint`, `npm run -s typecheck`, `npm run -s build`. Expected: all pass

- [ ] **Step 5: Commit** `feat(web): hold the runbook's step buttons until a release is ready`

---

### Task 7: E2E, documents and a look at the real page

**Files:**
- Modify: `e2e/tests/release-night.spec.ts`, `PRODUCT.md`, `DESIGN.md`

- [ ] **Step 1: E2E.** `release-night.spec.ts` is the only spec that ticks steps, and it already runs from create to completion, so it carries the create → In progress run. After the ad hoc step is added:
  - The contributor opens the first destination while the release is in Planning: the caption is visible and `Start: ${DEPLOY}` has count 0.
  - The Admin clicks "Mark ready" (the release has a component, destinations and no PRs, so no panel opens); `.release-status` reads "Ready".
  - The contributor's open page shows `Start: ${DEPLOY}` without a reload (give that `expect` a 15s timeout: the page polls every 5s, Playwright's default wait), then the test goes on as before. Change the comment "moved the release out of Planning" to "out of Ready".

- [ ] **Step 2: Documents**
  - PRODUCT.md: "There are no approval gates." becomes "There are no sign-offs: one person who manages releases marks a release ready, and its runbook can't be recorded until then."
  - DESIGN.md: the Status Pill entry gains a seventh tone, ready (ink on panel, ink outline; Ready only); the releases table line lists Ready; the release Head entry describes Mark ready (filled, Planning), its flag panel, and Back to planning (quiet, Ready); the runbook section describes the Planning caption and notes-only More. The Completion entry's "It is the page's one filled violet button" stays true, since Mark ready and Mark complete never show together; say so there.

- [ ] **Step 3: Run E2E**: `./scripts/e2e.sh` from the repo root (Git Bash, Docker running). Expected: all specs pass. Afterwards check that `http://localhost:8000/readyz` answers; the dev backend can die during E2E runs.

- [ ] **Step 4: Look at it in the dev app.** Run the migration in the dev stack by hand (it doesn't run on reload). At desktop and 375px widths check: the Planning head with both buttons, the flag panel with all three lines, the held caption, the Ready pill beside Planning's and In progress's on the list, and the runbook caption.

- [ ] **Step 5: Commit** `docs: describe the Ready status` (documents) and `test(e2e): mark a release ready before its runbook` (spec) separately.

## Rollout

- Merging deploys to Render and runs 0020. No rows change. Tell the team that releases still in Planning need marking ready once before anyone can record steps.
- **Check after deploy:** `/readyz` answers; a Planning release shows Mark ready; a release already In progress still records steps.
- **Rollback:** if any release has been marked ready, run `alembic downgrade 0019` while the new version is still deployed, then roll the app back. The old version fails to read a `ready` release, and the old image doesn't contain revision 0020 to downgrade from.
