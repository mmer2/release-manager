# Release Manager — Slice 1: Components and Destinations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Administrators manage the component list and the destination list (create, rename, describe, archive or restore, and order destinations) through an API and two admin pages. Every change is audited and readable in the audit log.

**Architecture:** This follows the Plan 1 patterns:
- `models` and an Alembic migration;
- `services/<thing>.py`, which flushes and audits but never commits;
- `api/<thing>.py`, whose handlers commit;
- `api/schemas/<thing>.py`, using Pydantic with `extra="forbid"`;
- the audit-coverage and route-auth gates;
- React pages under `frontend/src/admin/<thing>/` built from existing `DESIGN.md` components.

**Tech Stack:** Same as Plan 1: FastAPI, SQLAlchemy 2.0 (sync), Alembic, Postgres 16, React + TS + Vite, TanStack Query, Vitest + MSW, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md` (§2 permissions, §3 Catalogues). Slicing: Plan 2 is split into vertical slices (backend and UI together); this is Slice 1 of 6.

## Global Constraints

- Branch `feature/slice-1-catalogues` off `main`. Work in place (no worktree). Open a PR; `main` requires the `backend`, `frontend`, `api-types` and `e2e` checks to pass and the branch to be up to date.
- Commits use `type(scope): summary` with no trailers.
- **Permissions:**
  - Reading the lists needs `Permission.VIEW` (any signed-in user; later slices pick from them).
  - Every write needs `Permission.MANAGE_CATALOGUE` (Administrator only).
  - Admin pages are gated on `manage_catalogue`.
- **Never delete:** archiving sets `is_active=false`. Archived rows stay listed, desaturated, with the status written as text (DESIGN.md "Do leave deactivated items in place").
- **Names are case-insensitively unique**, archived rows included, via unique indexes on `lower(name)`. Names are stored as entered, after trimming.
- **Text rules** (shared module `domain/catalogue.py`; exact messages):
  - name: 1–100 characters after trim. Message: `"Use 1–100 characters."`
  - description: 0–500 characters after trim. Message: `"Use at most 500 characters."`
  - destination code: upper-cased, then `^[A-Z0-9_-]{1,16}$`. Message: `"Use 1–16 letters, numbers, dashes or underscores."`
- **Conflicts:**
  - component name in use: 409 code `component_name_taken`, message `"A component with that name already exists."`
  - destination name in use: 409 `destination_name_taken`, message `"A destination with that name already exists."`
  - destination code in use: 409 `destination_code_taken`, message `"That code is already used by another destination."`
  - stale write: 409 `stale_row_version`, message `"This was changed by someone else. Reload and try again."`
- **Optimistic concurrency:** `row_version` starts at 1 and goes up by 1 on every effective change. A no-op PATCH returns 200 with no audit row and no increment. An explicit `null` in a PATCH body returns 422 `validation_error` naming the field.
- **Audit actions** (exact): `component.created`, `component.updated`, `destination.created`, `destination.updated`, `destination.reordered`.
  - `entity_type` is `component` or `destination`, and `entity_id` is `str(id)`.
  - `destination.reordered` uses `entity_type="destination"`, `entity_id=None`, and `changes={"order": {"from": [codes…], "to": [codes…]}}`.
- **UI:** all UI work goes through the `impeccable` skill:
  - run `impeccable context --target <file>`;
  - read `reference/craft-floor.md` before editing UI;
  - follow `DESIGN.md`, using existing tokens and components only (`Field`, `SelectField`, `data-table`, `panel`, `inline-panel`, `notice`, `book-empty`, `btn-*`);
  - verify with screenshots at 1440×900 and 1024×768 against **http://localhost:5173**.

## Review Focus

1. **Duplicate names in different case.** Creating `Api V1` when `API V1` exists, including archived ones, gets 409 `component_name_taken`. A lost race on the unique index gets the same 409, never a 500. Test: Task 2 `test_create_component_duplicate_name_case_insensitive` (and its destination twin in Task 3).
2. **Code normalisation.** Code `eu` is stored and returned as `EU`. Codes `E U` and `é` are rejected with 422. Test: Task 3 `test_destination_code_is_upper_cased_and_validated`.
3. **Reorder with a stale or partial id list.** A list missing a destination, containing an unknown id, or repeating one gets 422 `invalid_order`, and nothing changes. Test: Task 3 `test_reorder_rejects_partial_or_unknown_ids`.
4. **Archived items.** They stay in GET results with `is_active: false`, so nothing disappears. Restoring sets `is_active` back to true. Test: Task 2 `test_archive_and_restore_component`.
5. **Non-admins.** A Release Admin, Contributor or Reader can GET both lists but gets 403 `forbidden` on every write. Test: Task 2 `test_catalogue_writes_are_admin_only`, parametrised over both resources and all write routes.

---

## File structure

```
backend/
  alembic/versions/0003_catalogues.py
  src/release_manager/
    domain/catalogue.py          # text rules + InvalidCatalogueText (shared by schemas)
    domain/audit_actions.py      # + COMPONENT_*, DESTINATION_*
    models/component.py  models/destination.py  models/__init__.py (register)
    services/components.py  services/destinations.py
    api/components.py  api/destinations.py  api/schemas/catalogue.py
    api/audit.py  api/schemas/audit.py   # + entity_label
    app.py                       # include the two routers
  tests/test_catalogue_schema.py  tests/test_components.py  tests/test_destinations.py
  tests/test_audit_coverage.py (append cases, extend Context)  tests/test_audit_api.py (entity_label)
frontend/src/
  admin/components/{ComponentsPage.tsx,ComponentForm.tsx,api.ts,ComponentsPage.test.tsx}
  admin/destinations/{DestinationsPage.tsx,DestinationForm.tsx,api.ts,DestinationsPage.test.tsx}
  admin/audit/describe.ts (+ sentences)  admin/audit/AuditLogPage.tsx (+ action options)
  app/nav.ts  app/App.tsx  app/base.css (only if a needed pattern is missing)
e2e/tests/catalogues.spec.ts
```

---

### Task 1: Catalogue schema and text rules

**Files:**
- Create: `backend/src/release_manager/domain/catalogue.py`, `models/component.py`, `models/destination.py`, `alembic/versions/0003_catalogues.py`
- Modify: `models/__init__.py` (import both, so Alembic metadata and `alembic check` see them)
- Test: `backend/tests/test_catalogue_schema.py`

**Interfaces:**
- Produces:
  - `domain.catalogue`:
    - constants `NAME_MAX = 100`, `DESCRIPTION_MAX = 500`, `CODE_PATTERN = r"^[A-Z0-9_-]{1,16}$"` and the three messages from Global Constraints;
    - `class InvalidCatalogueText(ValueError)`;
    - `normalize_name(raw: str) -> str` (trim, 1–100);
    - `normalize_description(raw: str) -> str` (trim, ≤500);
    - `normalize_code(raw: str) -> str` (trim, upper-case, pattern).
  - `Component` (table `component`): `id: UUID` pk, `name: str(100)`, `description: Text` (not null, default `""`), `is_active: bool` (default true), `created_at`, `updated_at` (timestamptz, server default now()), `row_version: int` (default 1). Unique index `uq_component_name_lower` on `lower(name)`.
  - `Destination` (table `destination`): `id`, `name: str(100)`, `code: str(16)`, `sort_order: int`, `is_active`, `created_at`, `updated_at`, `row_version`. Unique indexes `uq_destination_name_lower` on `lower(name)` and `uq_destination_code` on `code`. Check `ck_destination_code_upper` with `code = upper(code)`.
  - Migration `0003_catalogues` with `down_revision="0002"`. Its downgrade drops both tables.

- [ ] **Step 1: Write the failing tests**
  - `test_normalizers`:
    - `normalize_name("  API V1 ")` returns `"API V1"`;
    - `normalize_name("")` and `normalize_name("x"*101)` raise `InvalidCatalogueText` with the name message;
    - `normalize_code(" eu ")` returns `"EU"`;
    - `normalize_code("E U")`, `normalize_code("é")` and `normalize_code("A"*17)` raise with the code message;
    - `normalize_description("x"*501)` raises.
  - `test_component_name_unique_case_insensitive`: inserting `API V1`, then `api v1` (with `begin_nested`), raises `IntegrityError`.
  - `test_destination_code_must_be_upper`: a raw insert with code `eu` raises `IntegrityError` (the check constraint).
  - `test_orm_metadata_matches_migrations` already exists in `test_schema.py` and must stay green; run it.
- [ ] **Step 2: Run** `cd backend && uv run pytest tests/test_catalogue_schema.py -q`. Expected: FAIL (ImportError).
- [ ] **Step 3: Implement** the module, the models and the migration. Mirror 0002's style. The functional unique indexes are created with `sa.Index(..., sa.text("lower(name)"), unique=True)` in both the model `__table_args__` and the migration.
- [ ] **Step 4: Run** the new tests and `tests/test_schema.py`, then upgrade → downgrade → upgrade on the dev DB (`DATABASE_URL=postgresql+psycopg://rm:rm@localhost:5432/release_manager`). Expected: all pass, and `uv run alembic check` reports no new upgrade operations.
- [ ] **Step 5: Commit** `feat(catalogue): add component and destination tables`

### Task 2: Components API

**Files:**
- Create: `services/components.py`, `api/components.py`, `api/schemas/catalogue.py`
- Modify: `domain/audit_actions.py`, `app.py` (include the router), `tests/test_audit_coverage.py`
- Test: `backend/tests/test_components.py`

**Interfaces:**
- Consumes: Task 1 models and normalisers; `audit.record` and `audit.diff`; `deps.require`; `errors.Conflict`, `NotFound`, `ValidationFailed`.
- Produces:
  - `ComponentOut {id, name, description, is_active, created_at, row_version}`.
  - `CreateComponentRequest {name: str, description: str = ""}`.
  - `UpdateComponentRequest {row_version: int, name?: str, description?: str, is_active?: bool}`, which rejects explicit nulls the same way `UpdateUserRequest` does.
  - Text fields are validated through `domain.catalogue`. An `InvalidCatalogueText` becomes a 422 whose field message is the exact text.
  - `services.components`:
    - `list_components(db) -> list[Component]`, ordered by `lower(name)`;
    - `create(db, actor, *, name, description) -> Component`;
    - `update(db, actor, component_id, *, row_version, name=None, description=None, is_active=None) -> Component`.
  - Routes:
    - `GET /api/v1/components`: VIEW, returns all components including archived.
    - `POST /api/v1/components`: MANAGE_CATALOGUE, 201.
    - `PATCH /api/v1/components/{component_id}`: MANAGE_CATALOGUE.
    - An unknown id gets 404 `not_found`.
  - Audit: `component.created` with `changes={"name","description"}`; `component.updated` with `changes=diff` over name, description and is_active.
  - `test_audit_coverage.Context` gains `component: Component`. MUTATING_ROUTES gets `create-component` and `update-component` (a real change).

- [ ] **Step 1: Write the failing tests** in `test_components.py`:
  - `test_create_and_list_components`: the POST returns 201 with `row_version == 1`; the GET lists components sorted case-insensitively.
  - `test_create_component_duplicate_name_case_insensitive`: 409 `component_name_taken`. Include an archived original.
  - `test_update_component_audits_diff`: renaming gives `changes == {"name": {"from": "API V1", "to": "API v1 (public)"}}` and `row_version == 2`.
  - `test_noop_update_writes_nothing`: same values → 200, no new audit row, row_version unchanged.
  - `test_stale_row_version_409`.
  - `test_archive_and_restore_component`: `is_active` false, then true. The component stays in the GET result throughout.
  - `test_name_and_description_validation`: an empty name, a 101-character name and a 501-character description each give 422 with the exact messages.
  - `test_catalogue_writes_are_admin_only`: parametrise over (Release Admin, Contributor, Reader) × (POST components, PATCH component). Each gets 403 `forbidden`. A GET by those roles gets 200.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Use the duplicate-name handling pattern from `services/users.create`: a pre-check on `lower(name)` plus `IntegrityError` inside `begin_nested`, both mapping to the 409.
  - Use the `row_version` pattern from `services/users.update`.
  - Handlers commit.
- [ ] **Step 4: Run** `uv run pytest -q`, which includes the audit-coverage and route-auth gates; then ruff, `ruff format --check` and `mypy src`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(catalogue): component list API`

### Task 3: Destinations API with ordering

**Files:**
- Create: `services/destinations.py`, `api/destinations.py`
- Modify: `api/schemas/catalogue.py`, `domain/audit_actions.py`, `app.py`, `tests/test_audit_coverage.py`
- Test: `backend/tests/test_destinations.py`

**Interfaces:**
- Produces:
  - `DestinationOut {id, name, code, sort_order, is_active, created_at, row_version}`.
  - `CreateDestinationRequest {name, code}`. The new destination's `sort_order` is max + 1, or 1 if it is the first.
  - `UpdateDestinationRequest {row_version, name?, code?, is_active?}`.
  - `ReorderDestinationsRequest {ids: list[UUID]}`.
  - `services.destinations`:
    - `list_destinations(db)`, ordered by `sort_order`, then `name`;
    - `create(db, actor, *, name, code)`;
    - `update(db, actor, destination_id, *, row_version, name=None, code=None, is_active=None)`;
    - `reorder(db, actor, ids: list[UUID]) -> list[Destination]`.
  - `reorder` locks all destination rows with `FOR UPDATE`. `ids` must be exactly the set of all destination ids, archived included, with no repeats. Otherwise it raises `ValidationFailed(code="invalid_order", message="The order must list every destination exactly once.")`.
  - `reorder` sets `sort_order = index + 1` and bumps `row_version` only on rows whose position changed. It writes one `destination.reordered` audit event. If the order is unchanged, it writes no audit event.
  - Routes:
    - `GET /api/v1/destinations` (VIEW);
    - `POST /api/v1/destinations`;
    - `PATCH /api/v1/destinations/{destination_id}`;
    - `POST /api/v1/destinations/reorder`, which returns `list[DestinationOut]`.
    - The three writes need MANAGE_CATALOGUE.
  - `Context` gains `destination` and `other_destination`. Cases are `create-destination`, `update-destination` and `reorder-destinations`; the reorder case swaps the two.

- [ ] **Step 1: Write the failing tests:**
  - `test_create_destination_appends_to_order`: EU, AU, US get `sort_order` 1, 2, 3.
  - `test_destination_code_is_upper_cased_and_validated`: `eu` is stored as `EU`; `E U` and `é` get 422 with the exact message.
  - `test_duplicate_destination_name_and_code`: 409 `destination_name_taken` (case-insensitive) and 409 `destination_code_taken`.
  - `test_reorder_destinations`: posting [US, EU, AU] makes the GET return that order. There is one `destination.reordered` row with `changes == {"order": {"from": ["EU","AU","US"], "to": ["US","EU","AU"]}}`.
  - `test_reorder_rejects_partial_or_unknown_ids`: a missing id, an unknown id and a duplicate id each get 422 `invalid_order`, and the order is unchanged.
  - `test_reorder_unchanged_order_writes_no_audit`.
  - `test_archive_destination_keeps_it_listed`.
  - Extend `test_catalogue_writes_are_admin_only` (Task 2) with the three destination write routes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The duplicate pre-checks map the code and name unique-index names to their specific 409s. The IntegrityError fallback inspects `exc.orig.diag.constraint_name` to pick the right code.
- [ ] **Step 4: Run** the full backend suite, the gates, ruff and mypy. Expected: all pass.
- [ ] **Step 5: Commit** `feat(catalogue): destination list API with ordering`

### Task 4: Catalogue events in the audit log

**Files:**
- Modify: `api/audit.py`, `api/schemas/audit.py`, `frontend/src/admin/audit/describe.ts`, `frontend/src/admin/audit/AuditLogPage.tsx`, the generated `frontend/src/api/{openapi.json,schema.ts}`
- Test: `backend/tests/test_audit_api.py`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Produces: `AuditEventOut.entity_label: str | None`, the current name of the component or destination the event concerns, resolved by outer joins exactly like `subject` (`entity_type == "component"` → `component.name`; `"destination"` → `destination.name`). It is `None` otherwise.
- Sentences in `describeEvent` (exact):
  - `component.created`: `New component <name>`
  - `component.updated`:
    - renamed: `Component renamed: <from> → <to>`
    - archived: `<label> was archived`
    - restored: `<label> was restored`
    - otherwise: `<label> was updated`, with change lines
  - `destination.created`: `New destination <name> (<code>)`
  - `destination.updated`: the same pattern as components, with "Destination".
  - `destination.reordered`: `Destination order changed: <from codes joined " · "> → <to codes joined " · ">`
  - `<label>` is `entity_label`, falling back to `a component` or `a destination`.
- `ACTION_OPTIONS` gains `{ value: "component.", label: "Component changes" }` and `{ value: "destination.", label: "Destination changes" }`.

- [ ] **Step 1: Write the failing tests:**
  - Backend: `test_events_carry_entity_label`. Component and destination events return the current name; other events return `null`.
  - Frontend: `describes catalogue actions`, covering each sentence above from fixtures.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Regenerate the types: `release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `npm run gen:api`.
- [ ] **Step 4: Run** the backend suite and `npm run lint && npm run typecheck && npm test -- --run`. Expected: pass.
- [ ] **Step 5: Commit** `feat(audit): readable component and destination events`

### Task 5: Components admin page (Impeccable)

**Files:**
- Create: `frontend/src/admin/components/{api.ts,ComponentsPage.tsx,ComponentForm.tsx,ComponentsPage.test.tsx}`
- Modify: `app/nav.ts`, `app/App.tsx` (route `admin/components` behind `RequireAuth permission="manage_catalogue"`)

**Interfaces:**
- Produces, in `admin/components/api.ts`:
  - `useComponents()`, with query key `["components"]`;
  - `useCreateComponent()` and `useUpdateComponent()`, which invalidate `["components"]` and `["audit"]`.
- Nav item: `{ to: "/admin/components", label: "Components", description: "The services and apps a release can ship.", permission: "manage_catalogue" }`, placed before Users.
- Page layout, mirroring UsersPage:
  - Noto Serif title "Components" and a lede: "The services and apps a release can ship. Archived components stay listed but can't be added to new releases."
  - One violet **Add component** button that opens an inline panel (name, description).
  - A table with columns Name, Description, Status (`Active` / `Archived` as text) and Actions (**Edit**).
  - The Edit panel holds name, description, **Save** and **Cancel**, plus a separate quiet **Archive** / **Restore** button. Archive is reversible, so it is not in the danger group.
  - Archived rows use `row-inactive` styling.
  - Empty state: "No components yet." with hint "Add the services and apps your releases deploy."
  - Notices: `"<name> was added."`, `"<name> was archived."` and `"<name> was restored."` via the always-present `role="status"` region.
  - A 409 shows the server message. `stale_row_version` also shows **Reload**.

- [ ] **Step 1: Write the failing tests** (MSW):
  - `adds a component and shows it`;
  - `shows the duplicate-name message on 409`;
  - `archives and restores, keeping the row listed`;
  - `edit sends row_version and only changed fields`;
  - `shows the empty state`;
  - `Components link is visible only with manage_catalogue` (App test, as in the audit-log gating tests).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable: run context, read craft-floor, reuse existing classes. Add no new colours.
- [ ] **Step 4: Verify:**
  - `npm run lint && npm run typecheck && npx prettier --check src && npm test -- --run && npm run build` all pass.
  - Restart nothing: Vite polls. Sign in at http://localhost:5173 as `admin` / `DevPassw0rd-long-1`.
  - Capture with a small throwaway Node script outside the repo, run as `NODE_PATH=e2e/node_modules node <script>`. It uses `require("playwright")` to sign in, open the page and call `page.screenshot`. Capture the list with 3 components including one archived, the open Add panel, and the empty state, each at 1440×900 and 1024×768, into `.impeccable/review/slice1-components/`.
  - Fix what one look shows, then run `impeccable detect frontend/src/admin/components`.
- [ ] **Step 5: Commit** `feat(web): components admin page`

### Task 6: Destinations admin page with ordering (Impeccable)

**Files:**
- Create: `frontend/src/admin/destinations/{api.ts,DestinationsPage.tsx,DestinationForm.tsx,DestinationsPage.test.tsx}`
- Modify: `app/nav.ts`, `app/App.tsx`

**Interfaces:**
- Produces: `useDestinations()` (key `["destinations"]`), `useCreateDestination()`, `useUpdateDestination()` and `useReorderDestinations()`. All of them invalidate `["destinations"]` and `["audit"]`.
- Nav item: `{ to: "/admin/destinations", label: "Destinations", description: "Where releases deploy, in the order they usually run.", permission: "manage_catalogue" }`, placed after Components.
- **The table is the run order**, matching the margin cue rule for ordered lists in DESIGN.md: each row's position number sits in the margin column (violet Noto Serif), then the Name, Code, Status and Actions columns.
- **Actions:**
  - Edit opens an inline panel with name, code, Save, Cancel and quiet Archive / Restore.
  - **Move up** and **Move down** are quiet small buttons with accessible names `Move <name> up` and `Move <name> down`. They are disabled at the ends.
  - Each move sends one reorder request with the full id list.
  - Focus stays on the moved row's button after the move.
- The code hint under the field reads: "Used in runbook steps as {{destination.code}}, e.g. db_deploy-LIVE_EU."
- The empty state is "No destinations yet." with hint "Add the regions or environments releases go to."

- [ ] **Step 1: Write the failing tests:**
  - `adds a destination with an upper-cased code` (the server echo shows `EU`);
  - `moves a destination down and sends the full order`, asserting the request body `ids` order;
  - `disables Move up on the first row and Move down on the last`;
  - `keeps focus on the moved row's button`;
  - `shows the code-taken message on 409`;
  - the nav gating test.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable, as in Task 5.
- [ ] **Step 4: Verify** as in Task 5, capturing into `.impeccable/review/slice1-destinations/`. Capture the list of EU, AU, US with one archived, and the open edit panel.
- [ ] **Step 5: Commit** `feat(web): destinations admin page with ordering`

### Task 6a: Component deployment method (backend), added 2026-11-28 at the user's request

**Files:**
- Create: `backend/alembic/versions/0004_component_deployment_method.py`
- Modify:
  - `domain/catalogue.py`: add `DeploymentMethod(StrEnum)` with `AZURE_DEVOPS_PIPELINE = "azure_devops_pipeline"` and `BAMBOO = "bamboo"`, plus `DEPLOYMENT_METHOD_LABELS = {AZURE_DEVOPS_PIPELINE: "Azure DevOps Pipeline", BAMBOO: "Bamboo"}`.
  - `models/component.py`
  - `api/schemas/catalogue.py`
  - `services/components.py`
  - the generated API types
- Test: `tests/test_components.py`, `tests/test_catalogue_schema.py`, `tests/test_audit_coverage.py` (the create payload gains the method)

**Interfaces:**
- `Component.deployment_method`: `String(32)`, **nullable**, with check `ck_component_deployment_method` limited to the enum values or NULL.
  - Rows that already exist stay NULL, shown as "Not set".
  - Migration `0004` has `down_revision="0003"` and its downgrade drops the column.
- `ComponentOut.deployment_method: DeploymentMethod | None`.
- `CreateComponentRequest.deployment_method: DeploymentMethod`. It is **required**: missing or unknown gives 422 `validation_error` on field `deployment_method`.
- `UpdateComponentRequest.deployment_method?: DeploymentMethod`. Explicit null gives 422, so a set method can't be unset.
- Audit:
  - `component.created` changes gain `deployment_method`.
  - `component.updated` diffs include `deployment_method` (enum value strings).

- [ ] **Step 1: Write the failing tests:**
  - `test_create_component_requires_deployment_method` (missing gives 422; `"jenkins"` gives 422);
  - `test_create_component_with_deployment_method` (it's echoed back, and the audit row's changes carry it);
  - `test_update_deployment_method_audits_diff` (`{"deployment_method": {"from": "bamboo", "to": "azure_devops_pipeline"}}`);
  - `test_existing_component_without_method_lists_as_null`;
  - a schema test that the check constraint rejects `"jenkins"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Regenerate the API types.
- [ ] **Step 4: Run** the full backend suite, ruff, mypy and `alembic check`, plus a 0004 upgrade, downgrade, upgrade on the dev DB. Expected: pass.
- [ ] **Step 5: Commit** `feat(catalogue): component deployment method`

### Task 6b: Components page search and deployment method (Impeccable), added 2026-11-28 at the user's request

**Files:**
- Modify: `frontend/src/admin/components/{ComponentsPage.tsx,ComponentForm.tsx,api.ts,ComponentsPage.test.tsx}`, `frontend/src/admin/audit/describe.ts`
- Test: `ComponentsPage.test.tsx`, `AuditLogPage.test.tsx`

**Interfaces and behaviour:**
- **Search** mirrors `admin/users/UsersPage.tsx` exactly:
  - a `form role="search"` with the `filters users-search` classes and a `Field` with label **Search components**, `type="search"`;
  - client-side, case-insensitive substring match on **name or description**;
  - an `aria-live` count `Showing N of M components` while searching;
  - an empty state `No components match "<query>"` with hint `Search looks at component names and descriptions, including archived components.` and a **Clear search** button that refocuses the box;
  - Escape clears it;
  - archived components are included.
- **Deployment method:**
  - The Add and Edit forms get a `SelectField` labelled **Deployment method**, with options **Azure DevOps Pipeline** and **Bamboo**.
  - On Add, a first disabled placeholder option `Choose a method` is selected, and submitting without a choice shows the field error `Choose a deployment method.` without calling the API.
  - On Edit for a legacy row with no method, the placeholder shows until a method is chosen. Saving without choosing leaves it unset, because the field isn't sent.
  - The table gets a **Deployment method** column between Description and Status, showing the label or `Not set`.
- **Audit:** `changeLines` shows method labels (`Bamboo → Azure DevOps Pipeline`), not the raw values.

- [ ] **Step 1: Write the failing tests:**
  - `searches by name or description, case-insensitively, with a count`;
  - `keeps archived components searchable`;
  - `shows an empty state with Clear search`;
  - `Escape clears the search`;
  - `requires a deployment method when adding`;
  - `sends the chosen deployment method`;
  - `shows Not set for components without a method`;
  - and in the audit tests, `shows deployment method labels in change lines`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable (context, craft-floor, existing classes only).
- [ ] **Step 4: Verify.** Run lint, typecheck, prettier, tests and build. Then recapture `.impeccable/review/slice1-components/` at 1440 and 1024: the list with the method column, a search with matches, the empty search state, and the Add panel with the dropdown open or with its error.
- [ ] **Step 5: Commit** `feat(web): components search and deployment method`

### Task 7: E2E flow and design check

**Files:**
- Create: `e2e/tests/catalogues.spec.ts`
- Modify: `DESIGN.md` only if the finish review says the system changed. Otherwise leave it.

- [ ] **Step 1: Write the spec.**
  1. The admin signs in.
  2. They add component `API V1` with a description and Deployment method **Bamboo**. The table shows Bamboo.
  2a. They search "api" and see only `API V1` with "Showing 1 of …".
  3. They add destinations `Europe` (EU) and `Australia` (AU).
  4. They move AU above EU.
  5. They archive `API V1`, which stays listed as Archived.
  6. The audit log, filtered to "Component changes", shows `API V1 was archived`.
  7. A Reader sees no Components or Destinations link, and `/admin/components` shows "You don't have access to this page."
- [ ] **Step 2: Run** `./scripts/e2e.sh`. Expected: `2 passed` (foundation + catalogues). Afterwards, confirm the dev backend at http://localhost:8000/readyz is still ready; restart it if not.
- [ ] **Step 3: Impeccable finish review.** Spawn `impeccable-finish-reviewer` with these inputs:
  - the surface brief `.impeccable/surfaces/frontend-src-app-layout-tsx.md`;
  - `DESIGN.md`;
  - the Task 5 and Task 6 captures;
  - the craft-floor path;
  - "code-led, no image generation".
  Apply a `fix` disposition in one batch. If the finish review reports a system change, run the documenter to refresh DESIGN.md.
- [ ] **Step 4: Commit** `test(e2e): catalogue admin flow`, then open the PR.

---

## Done when
- The PR is green on all four required checks.
- An Administrator can manage components and destinations at http://localhost:5173, and every change reads correctly in the audit log.
- Non-admins can read both lists through the API but cannot change them or see the pages.
- The finish review disposition is `ship`.
