# Release Manager — Release Owner and a Clearer Create Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every release has a required owner (an active Admin or Release Admin, defaulting to the creator); destinations can get a planned date while the release is being created; the create form becomes three clear panels.

**Architecture:** As in Slices 1–5:
- `domain/releases.py` gains the owner-eligibility rule and messages;
- migration `0010` adds `release.owner_id`, backfilled from `created_by`;
- `services/releases.py` and `services/release_setup.py` validate before writing and audit in the same transaction;
- `api/releases.py` gains the owner-candidates route;
- the frontend reworks `CreateReleaseForm` into three panels, and shows and edits the owner on the release page and the list.

There are no new dependencies.

**Tech Stack:** As before (FastAPI, SQLAlchemy 2.0 sync, Alembic, Postgres 16, React 19 + TS + Vite, TanStack Query, Vitest + MSW, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-06-release-owner-and-create-form-design.md` (approved 2026-12-06).

## Global Constraints

- **Branch and PR:**
  - Branch `feature/release-owner` off `main`, worked in place.
  - PR to `main`; it requires the `backend`, `frontend`, `api-types` and `e2e` checks, and is squash-merged.
  - Merging deploys to Render and runs migration `0010`.
- **Commits:** `type(scope): summary`, no trailers.
- **Keep the tree green between tasks:**
  - Regenerate API types after any API change: `release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `npm run gen:api`.
  - Backend tasks make the smallest frontend edits needed for typecheck and vitest to stay green. Real UI comes in Tasks 3–4.
- **Eligible owner:** `is_active` and `role in {admin, release_admin}`.
  - Message `OWNER_MESSAGE = "Choose an active Admin or Release Admin."`, a 422 on `owner_id`.
- **Owner candidates:** `GET /api/v1/releases/owner-candidates` (`MANAGE_RELEASES`) → `[{id, display_name}]`.
  - Eligible users only, ordered by `lower(display_name)`, then `id`.
  - Contributor and Reader get 403.
  - Register the route before `/{version}`.
- **Create** `POST /api/v1/releases`:
  - Body: `{version, git_branch?, summary_md?, owner_id, destinations?: [{destination_id, planned_on?: date|null}], components?: [...]}`. `destination_ids` is removed. Components keep `destination_ids` (catalogue ids).
  - Field paths: `owner_id`; `destinations.<i>.destination_id` (inactive or unknown → `"Choose an active destination."`; a duplicate → `"<name> is already in this release."` on its **second** occurrence); `destinations.<i>.planned_on`.
  - A component destination outside the request's destinations → `components.<i>.destination_ids`, `"Choose destinations in this release."`
  - `planned_on`: any valid date, past dates included.
  - Everything is validated before the first write (existing rule).
- **Update** `PATCH /api/v1/releases/{version}` gains optional `owner_id` (eligible when sent; explicit `null` rejected, like other fields).
  - Same `row_version`, stale and no-op rules as today.
  - Completed and cancelled releases stay read-only, owner included.
- **Read models:** `ReleaseOut.owner` and `ReleaseSummaryOut.owner` are `PersonOut {id, display_name}`.
- **Audit:**
  - `release.created` payload gains `owner: <display name>`.
  - `release.updated` gains `owner: {from, to}` (display names) when it changes.
  - `release.destination_added` gains `planned_on: <ISO date | null>`, both at create time and through `POST /…/destinations`.
  - Names are snapshots.
- **Migration `0010`** (`down_revision="0009"`):
  - add `owner_id` nullable;
  - `UPDATE release SET owner_id = created_by` (unconditional);
  - set NOT NULL;
  - FK `fk_release_owner_id_user` `ON DELETE RESTRICT`;
  - index `ix_release_owner_id`.
  - Downgrade drops it.
- **UI:**
  - **Impeccable for everything:** `context --target`, `craft-floor.md`, DESIGN.md. No position numbers; calm; colour only for meaning.
  - **Create form, option B:** three stacked panels inline on the releases page.
    - **Details:** Version, Git branch, Release owner (select, signed-in user preselected), Summary.
    - **Destinations:** hint "Each gets its own runbook."; each row has a tick plus a "Planned" date field shown only while ticked.
    - **Components:** existing PendingComponents.
    - The actions sit below the panels.
  - **Untick then re-tick restores a typed date.** Only ticked destinations are sent.
  - **Release page head:** "Owner: <name>".
    - Edit release has an owner select.
    - If the current owner isn't among the candidates, it shows as the current option labelled "<name> (no longer eligible)", and Save is refused client-side with `OWNER_MESSAGE` until an eligible owner is chosen.
  - **Releases list:** a new "Owner" column.
  - **History sentences:**
    - "Created with <name> as owner."
    - "The release owner changed to <name>."
    - "<destination> was added, planned for <date>." The date uses the row date style; a destination with no date keeps the existing sentence.
  - **Screenshots:** route interception at 1024 and 1440; never write to the dev DB.

## Review Focus

1. **Release made before this change:** after migration it shows its creator as owner and can be edited normally. Test: Task 1 `test_migration_backfills_owner_from_created_by`.
2. **Ineligible owner via a crafted request** (Contributor id, deactivated Admin, unknown uuid) on create and update → 422 `owner_id`, nothing written. Test: Task 1 `test_owner_must_be_eligible_on_create_and_update`.
3. **Typed date survives untick/re-tick and isn't sent for unticked destinations.** Test: Task 3 `keeps a typed planned date across untick and re-tick, sends only ticked`.
4. **Owner later demoted:** the release still reads them; the Edit form shows "(no longer eligible)" and won't save until changed. Tests: Task 1 `test_owner_kept_when_later_ineligible`; Task 4 `edit requires an eligible owner when the current one isn't`.
5. **Duplicate destination in one create request:** the error lands on the second row, not the first. Test: Task 2 `test_duplicate_destination_errors_on_second_occurrence`.

---

## File structure

```
backend/
  alembic/versions/0010_release_owner.py
  src/release_manager/
    domain/releases.py               # OWNER_MESSAGE, is_eligible_owner
    models/release.py                # owner_id
    services/releases.py             # owner on create/update, owner_candidates
    services/release_setup.py        # owner_id + destinations[{destination_id, planned_on}]
    services/runbooks.py             # destination_added audit gains planned_on
    api/releases.py  api/schemas/releases.py
  tests/test_release_owner.py  tests/test_release_create.py
frontend/src/
  releases/{CreateReleaseForm.tsx, CreateDestinations.tsx, EditReleaseForm.tsx, ReleasePage.tsx, ReleasesPage.tsx, api.ts, …tests}
  admin/audit/describe.ts
e2e/tests/ (create-flow helpers updated)
```

---

### Task 1: Release owner — backend

**Files:**
- Create: `alembic/versions/0010_release_owner.py`, `tests/test_release_owner.py`
- Modify: `domain/releases.py`, `models/release.py`, `services/releases.py`, `services/release_setup.py` (pass `owner_id` through), `api/releases.py`, `api/schemas/releases.py`, `tests/test_audit_coverage.py`, existing tests that create releases (add `owner_id`), frontend call sites for typecheck (create sends the signed-in user's id)

**Interfaces:**
- `domain.releases.OWNER_MESSAGE`; `is_eligible_owner(user: User) -> bool`.
- `services.releases.owner_candidates(db) -> list[User]`.
- `services.releases.create(..., owner_id: uuid.UUID)` and `update(..., owner_id: uuid.UUID | None = None)`; `release_setup.create_release(..., owner_id: uuid.UUID, ...)`.
- `PersonOut` owner on `ReleaseOut` and `ReleaseSummaryOut`.

- [ ] **Step 1: Write the failing tests:**
  - `test_migration_backfills_owner_from_created_by` (upgrade from 0009 with an existing release → owner = created_by; NOT NULL);
  - `test_create_requires_owner` (missing → 422);
  - `test_owner_must_be_eligible_on_create_and_update` (contributor, reader, inactive admin, unknown id → 422 `owner_id` with OWNER_MESSAGE; no release row, no audit);
  - `test_update_changes_owner_and_audits_diff`;
  - `test_owner_noop_update_no_audit`;
  - `test_owner_kept_when_later_ineligible` (demote owner → GET still returns them; a branch-only PATCH without `owner_id` still succeeds);
  - `test_read_only_release_rejects_owner_change`;
  - `test_owner_candidates_lists_eligible_in_name_order` and `test_owner_candidates_role_matrix`;
  - `test_list_and_detail_include_owner`;
  - `release.created` audit includes `owner`.
- [ ] **Step 2: Run** `uv run pytest tests/test_release_owner.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite, ruff, `mypy src`, `alembic check`, and upgrade → downgrade → upgrade on the dev DB. Regenerate the API types; run frontend typecheck and vitest. Expected: pass.
- [ ] **Step 5: Commit** `feat(releases): release owner`

### Task 2: Planned dates in one-step create — backend

**Files:**
- Modify: `services/release_setup.py`, `services/runbooks.py` (`add_destination` audit gains `planned_on`), `api/schemas/releases.py`, `api/releases.py`, the frontend create call (map ticked ids to `{destination_id}` for typecheck)
- Test: `tests/test_release_create.py` (move the existing one-step-create tests here if they live elsewhere and need the new shape)

**Interfaces:**
- `CreateReleaseDestinationRequest {destination_id: UUID, planned_on: date | None = None}`; `CreateReleaseRequest.destinations: list[CreateReleaseDestinationRequest]`.
- `create_release(..., destinations: Sequence[DestinationChoice], ...)`, where `DestinationChoice(destination_id, planned_on)`.

- [ ] **Step 1: Write the failing tests:**
  - `test_create_sets_planned_dates_per_destination`;
  - `test_destination_without_date_is_null`;
  - `test_past_planned_date_accepted`;
  - `test_duplicate_destination_errors_on_second_occurrence` (path `destinations.1.destination_id`);
  - `test_inactive_destination_error_path`;
  - `test_component_destination_outside_request_422` (path `components.0.destination_ids`);
  - `test_destination_ids_field_rejected` (extra=forbid);
  - `test_destination_added_audit_records_planned_on` (create time and `POST /…/destinations` with a date; null when none);
  - `test_create_is_atomic_on_bad_destination_date` (invalid date string → 422, nothing written).
- [ ] **Step 2: Run** `uv run pytest tests/test_release_create.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates; regenerate the API types; frontend typecheck and vitest.
- [ ] **Step 5: Commit** `feat(releases): planned dates at create`

### Task 3: Three-panel create form (Impeccable)

**Files:**
- Create: `releases/CreateDestinations.tsx` (+ test)
- Modify: `releases/CreateReleaseForm.tsx`, `releases/api.ts` (`useOwnerCandidates`), `app/base.css`, `DESIGN.md`
- Test: `releases/ReleasesPage.test.tsx` (create flow)

**Interfaces:**
- Consumes: Task 1's `GET /owner-candidates` and the `owner_id` field; Task 2's `destinations` shape and error paths.
- `<CreateDestinations options ticked dates onTickedChange onDateChange errorsFor firstRef />`: the tick plus planned date rows.

- [ ] **Step 1: Write the failing tests:**
  - `renders Details, Destinations and Components panels`;
  - `release owner defaults to the signed-in user and lists candidates`;
  - `sends owner_id and destinations with planned dates`;
  - `keeps a typed planned date across untick and re-tick, sends only ticked`;
  - `date field shows only for ticked destinations`;
  - `owner error shows in Details and focuses the select`;
  - `destination row error shows on its row` (`destinations.1.destination_id`);
  - `candidates load failure offers Retry`.
- [ ] **Step 2: Run** `npx vitest run src/releases`. Expected: FAIL.
- [ ] **Step 3: Implement** with Impeccable; capture create-empty, create-filled and create-errors at 1024 and 1440 under `.impeccable/review/owner-create/`.
- [ ] **Step 4: Run** vitest, typecheck, lint, prettier.
- [ ] **Step 5: Commit** `feat(web): three-panel create form with owner and planned dates`

### Task 4: Owner on the release page, edit, list and History (Impeccable)

**Files:**
- Modify: `releases/ReleasePage.tsx`, `releases/EditReleaseForm.tsx`, `releases/ReleasesPage.tsx`, `admin/audit/describe.ts`, `DESIGN.md`
- Test: `releases/ReleasePage.test.tsx`, `releases/ReleasesPage.test.tsx`, `admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: Task 1's `owner` on the read models and `owner_id` on PATCH; `useOwnerCandidates` from Task 3.

- [ ] **Step 1: Write the failing tests:**
  - `head shows Owner: <name>`;
  - `edit changes the owner` (PATCH body has `owner_id`);
  - `edit requires an eligible owner when the current one isn't` (shows "(no longer eligible)", Save refused with OWNER_MESSAGE, saving after choosing sends the new id);
  - `releases list shows an Owner column`;
  - History sentences: "Created with Ana Ruiz as owner.", "The release owner changed to Ana Ruiz.", "Australia was added, planned for <date>." and the unchanged no-date sentence.
- [ ] **Step 2: Run** `npx vitest run src/releases src/admin`. Expected: FAIL.
- [ ] **Step 3: Implement** with Impeccable; screenshots of the head, edit (including the ineligible state) and list under `.impeccable/review/owner-create/`.
- [ ] **Step 4: Run** vitest, typecheck, lint, prettier.
- [ ] **Step 5: Commit** `feat(web): show and change the release owner`

### Task 5: E2E

**Files:**
- Modify: e2e specs and helpers that create releases (`runbooks.spec.ts`, `release-night.spec.ts`, `releases.spec.ts` as needed)

- [ ] **Step 1: Update** the create flows for the new form.
  - The owner defaults to the signed-in user; assert it shows on the release page.
  - Add one check: a planned date entered at create time appears beside the destination on the release page.
- [ ] **Step 2: Run** `./scripts/e2e.sh` once; then check `curl -s localhost:8000/readyz`. Expected: all pass, ready.
- [ ] **Step 3: Commit** `test(e2e): release owner and planned dates at create`
