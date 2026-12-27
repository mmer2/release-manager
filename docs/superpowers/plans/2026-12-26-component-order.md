# Component Deployment Order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each component an optional deployment order that new releases copy and their runbooks follow.

**Architecture:** `component.deployment_order` is a nullable integer edited like any other component field. Creating a release copies every set number into `release.deployment_order`, a JSON object of component id to number. Runbook generation sorts by that copy, and a component added later is slotted in against it.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, PostgreSQL; React, TypeScript, TanStack Query; pytest, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-component-order-design.md`

## Global Constraints

- Whole numbers from 1 to 999, or none. Message: `Enter a whole number from 1 to 999, or leave it empty.`
- Hint: `Lower numbers deploy first. Leave empty for no set order.` Label and column: `Deployment order`. No number reads `Not set`.
- Lowest number first; the same number goes alphabetically (case-insensitive); no number goes last, alphabetically.
- Runbooks read only the release's copy, never the component's current number. Existing releases have an empty copy and behave as today.
- No existing step changes its order relative to another when a component joins.
- One audit event per change, none for a no-op. Administrators only. Stale saves answer 409 `stale_row_version`.
- New Alembic revision `0022`; regenerate `openapi.json` and `schema.ts`; backend tests run with `-W error`.
- Placeholder names only. Commit by path; never add the user's own local files.

## Review Focus

1. A Deploy step whose title someone edited: a late component still slots around it, because the match is by component, not title (Task 2).
2. Deploy steps someone has dragged out of order: a late component goes below every earlier one, and nothing else moves (Task 2).
3. A number changed or cleared after the release was created: later destinations and components still use the copy (Task 2).
4. Editing another field on a component: its number is left alone, and is not sent (Tasks 1 and 3).
5. Input such as ` 07 `, `0`, `1.5`, `-1`, `1e2` or `1000`: ` 07 ` saves as 7 and the rest show the message without a request (Task 3).

---

### Task 1: The field on a component

**Files:**
- Create: `backend/alembic/versions/0022_component_deployment_order.py`
- Modify: `backend/src/release_manager/domain/catalogue.py`, `models/component.py`, `models/release.py`, `api/schemas/catalogue.py`, `api/components.py`, `services/components.py` (all under `backend/src/release_manager/`)
- Modify: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (generated)
- Test: `backend/tests/test_components.py`, `backend/tests/catalogue_helpers.py`; create `backend/tests/test_component_order_migration.py`

**Interfaces:**
- Produces: `Component.deployment_order: int | None`; `Release.deployment_order: dict[str, int]` (component id string to number, default `{}`); `deployment_order` on `CreateComponentRequest`, `UpdateComponentRequest` and `ComponentOut`; `make_component(..., deployment_order: int | None = None)`.

- [ ] **Step 1: Write the migration test**, using the scratch-database pattern of `test_release_emails_migration.py`: `test_migration_0022_both_ways`. At 0021 insert one user, component and release; after upgrading, the component's `deployment_order` is `None` and the release's is `{}`; inserting a component with 0 or 1000 raises `IntegrityError`; after downgrading, neither column exists and both rows remain.

- [ ] **Step 2: Write the API tests** in `test_components.py`:

```python
def test_create_component_with_deployment_order(...)      # 3 -> 201, body and row 3, in the audit changes
def test_create_component_deployment_order_defaults_to_none(...)  # omitted -> null
def test_update_deployment_order_audits_change(...)       # 2 -> 3: changes == {"deployment_order": {"from": 2, "to": 3}}
def test_clear_deployment_order_with_null(...)            # 2 -> null: 200, None, {"from": 2, "to": None}
def test_update_other_field_keeps_deployment_order(...)   # PATCH description only -> still 2, not in changes
def test_same_deployment_order_is_no_op(...)              # 2 -> 2, and null -> null: no audit, row_version unchanged
def test_components_may_share_a_deployment_order(...)     # two created with 2 -> both 201

@pytest.mark.parametrize("value", [0, -1, 1000, 1.5, "3", True])
def test_deployment_order_out_of_range_422(...)
    # POST and PATCH -> 422, fields == [{"field": "deployment_order",
    #   "message": "Enter a whole number from 1 to 999, or leave it empty."}]
```

- [ ] **Step 3: Run them.** `cd backend && uv run pytest -q tests/test_components.py tests/test_component_order_migration.py`. Expected: the new tests FAIL (unknown revision 0022, extra field refused).

- [ ] **Step 4: Implement.**
  - Domain: `DEPLOYMENT_ORDER_MIN = 1`, `DEPLOYMENT_ORDER_MAX = 999`, `DEPLOYMENT_ORDER_MESSAGE`.
  - Migration: `component.deployment_order` nullable `Integer` with check `ck_component_deployment_order` (`deployment_order BETWEEN 1 AND 999`); `release.deployment_order` `JSONB NOT NULL DEFAULT '{}'`. Models match.
  - Schema type `CatalogueDeploymentOrder`: a `BeforeValidator` refusing anything that is not a plain `int` in range (a `bool` is not) with the message, plus `Field(ge=1, le=999)` for the OpenAPI schema.
  - `services.components.create(..., deployment_order: int | None = None)`.
  - `services.components.update(..., deployment_order: int | None | EllipsisType = ...)`: `...` keeps the number and `None` clears it. The route passes `...` when `"deployment_order" not in body.model_fields_set`.

- [ ] **Step 5: Regenerate the API types.** `(cd backend && uv run release-manager export-openapi --output ../frontend/src/api/openapi.json) && (cd frontend && npm run gen:api)`.

- [ ] **Step 6: Run Step 3 again, then** `uv run ruff check . && uv run ruff format --check . && uv run mypy`. Expected: all pass. Update the existing audit assertion in `test_create_and_list_components` if it compares the whole `changes` object.

- [ ] **Step 7: Commit** `feat: deployment order on components`.

### Task 2: Releases copy the order and runbooks follow it

**Files:**
- Modify: `backend/src/release_manager/services/releases.py` (`create`), `services/runbooks.py` (`_generate`, `add_deploy_steps`)
- Test: create `backend/tests/test_component_order.py`

**Interfaces:**
- Consumes: Task 1's two columns and `make_component(deployment_order=)`.
- Produces: in `services/runbooks.py`, `_deploy_key(release: Release, component: Component) -> tuple[int, str]` (its number, or 1000 when it has none, then the lowercased name) and `_slot(db: Session, release: Release, component: Component, group: Sequence[RunbookStep]) -> int` (the index to insert at).

- [ ] **Step 1: Write the failing tests**, through the API, comparing Deployment step titles and checking positions run 1 to n:

```python
def test_new_release_follows_the_order(...)
    # Alpha none, bravo 2, Charlie 2, Delta 1, echo none -> Delta, bravo, Charlie, Alpha, echo
def test_new_release_without_any_order_is_alphabetical(...)
def test_release_copies_every_number_not_just_its_components(...)
    # release.deployment_order holds a component that is not in the release, and no unset ones
def test_destination_added_after_the_order_changed_uses_the_copy(...)
    # numbers swapped and one cleared after creation; the new destination matches the first
def test_late_component_slots_before_between_and_after(...)   # 10, 30 present; add 5, 20, 40
def test_late_component_goes_above_unordered_ones(...)
def test_late_component_goes_below_the_last_started_step(...)
    # A(10) and C(30) done, D(40) not: B(20) goes after C and before D
def test_failed_then_undone_step_counts_as_started(...)
def test_late_component_goes_below_every_earlier_one_after_a_reorder(...)
    # hand order C(30), A(10): B(20) goes last; C and A keep their order
def test_ad_hoc_steps_are_left_alone(...)                     # A(10), "Flush cache", C(30) + B(20) -> A, Flush cache, B, C
def test_edited_title_still_counts_as_its_component(...)
def test_late_component_without_a_number_goes_last(...)       # even when alphabetically first
def test_number_given_after_the_release_is_ignored(...)       # goes last
def test_limited_component_given_another_destination_slots_in(...)
def test_release_with_no_copy_appends_as_before(...)          # Release row with {} and numbered components
def test_other_steps_keep_their_row_version(...)
```

- [ ] **Step 2: Run them.** `uv run pytest -q tests/test_component_order.py`. Expected: FAIL on order. The no-order, no-copy and row-version cases may pass, since they pin today's behaviour.

- [ ] **Step 3: Implement.**
  - `releases.create`: set `deployment_order={str(id): number}` from every component with a number, archived included.
  - `_generate`: sort the entries by `_deploy_key`, keeping the current query order for ties.
  - `add_deploy_steps`: with no copied number, append as today. Otherwise insert at `_slot(...)` in the locked group and `_renumber`.
  - `_slot`, matching steps to components through `release_component_id`:

```python
floor = 0
for index, step in enumerate(group):
    started = has_started(StepStatus(step.status), step.last_failed_at)
    if started or (step is a Deploy step and its key < new key):
        floor = index + 1
for index in range(floor, len(group)):
    if group[index] is a Deploy step and its key > new key:
        return index
return len(group)
```

- [ ] **Step 4: Run the file, then the whole backend suite**, ruff and mypy. Expected: all pass.

- [ ] **Step 5: Commit** `feat: new runbooks follow the deployment order`.

### Task 3: The field and column on the Components page

**Files:**
- Modify: `frontend/src/admin/components/ComponentForm.tsx`, `ComponentsPage.tsx`, `frontend/src/admin/audit/describe.ts`, `frontend/src/app/base.css`, `DESIGN.md`, `AGENTS.md`
- Test: `ComponentsPage.test.tsx`, `frontend/src/admin/audit/AuditLogPage.test.tsx`; add `deployment_order` to component fixtures the types now require

**Interfaces:**
- Consumes: `deployment_order` in the generated API types.
- Produces: `parseDeploymentOrder(text: string): number | null | undefined` in `frontend/src/admin/components/deploymentOrder.ts` (`null` for empty, `undefined` for invalid).

- [ ] **Step 1: Write the failing tests.**
  - The table has a `Deployment order` column after `Deployment method`, showing `2` for one row and `Not set` for another; row order stays as the API sent it.
  - Adding with `3` posts `deployment_order: 3`; adding with it empty posts `null`.
  - Editing 2 to ` 07 ` sends only `row_version` and `deployment_order: 7`; clearing it sends `null`; changing only the description leaves `deployment_order` out.
  - `0`, `1.5`, `-1`, `1e2`, `1000` and `abc` each show the message on the field and send nothing; typing clears it.
  - A server 422 on `deployment_order` shows on the field, not in the form alert.
  - An unsaved number counts as an unsaved edit (the archive group is held, as for other fields).
  - Audit: only this field changed reads `Billing API's deployment order changed: 2 → 3`; cleared reads `2 → Not set`; with other fields it is a change line.

- [ ] **Step 2: Run them.** `cd frontend && npx vitest run src/admin`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** A `Field` with `inputMode="numeric"` after Deployment method in the form; the right-aligned column (classes `col-order` and `cell-order`, with a wider left gap on Team) and the edit row's `colSpan` raised to 6; `Not set` through the existing `cell-unset`; the audit wording in `describeCatalogueUpdate` and `show`.

- [ ] **Step 4: Update the design rules.** In `DESIGN.md`, describe the column and field, and add to the "no position numbers" rule: a component's deployment order on the Components page is the one exception, because it is a value people set. Add the same exception to the matching line in `AGENTS.md`.

- [ ] **Step 5: Run** `npx vitest run`, `npm run lint`, `npm run format:check` (or the repo's equivalents) and `npm run build`. Expected: all pass.

- [ ] **Step 6: Look at the page** at 1280px and 375px with real data, form open and with the error showing. Expected: matches the approved demo and the page itself does not scroll sideways.

- [ ] **Step 7: Commit** `feat: set the deployment order on the Components page`.

### Task 4: End to end

**Files:**
- Create: `e2e/tests/component-order.spec.ts`

- [ ] **Step 1: Write the test** `component order: new releases follow it and existing ones keep theirs`, with names unique to this file. Create three components: Order Alpha (3), Order Bravo (1), Order Charlie (2), and a destination. Create the first release with Alpha and Bravo: its Deploy steps read Bravo, Alpha. Change Alpha to 1 and Bravo to 3. Add Charlie to the first release: Bravo, Charlie, Alpha. Create a second release with all three: Alpha, Charlie, Bravo.

- [ ] **Step 2: Run the whole E2E suite** against a fresh database. Expected: 12 passed.

- [ ] **Step 3: Commit** `test: component order end to end`.

## Before handing over

- [ ] Full backend suite, frontend suite, ruff, mypy, lint, build, E2E, and `git diff --exit-code` after regenerating the API types.
- [ ] Push the branch and give the user local test steps. No pull request until they ask.
