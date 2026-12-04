# Release Manager — Slice 4: Destinations and Runbook Generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A release gets destinations, and each destination gets its own runbook. The runbook is built from the global template (Pre-deployment and Post-deployment), a "Deploy <component>" step for every component going to that destination, and ad hoc steps. People with the right role can add, edit, remove and reorder steps. Ticking steps off is Slice 5.

**Architecture:** This follows Slices 1–3:
- `domain/runbooks.py` holds the rules and messages;
- models `release_destination`, `runbook_step` and `release_component_destination`, plus `release_component.all_destinations`, in migration `0008`;
- `services/runbooks.py` handles generation and step writes; it locks the release row, flushes and audits with `release_id`, and never commits;
- `api/runbooks.py` contains the routes; handlers commit;
- the frontend adds a **Runbook** tab and a **Destinations** section to the release page.

There are no new dependencies. The dnd-kit drag and keyboard reordering is reused from the template page.

**Tech Stack:** As before (FastAPI, SQLAlchemy 2.0 sync, Alembic, Postgres 16, React 19 + TS + Vite, TanStack Query, Vitest + MSW, Playwright, dnd-kit).

**Spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md` §3 (ReleaseDestination, RunbookStep, Generating the runbook) and §4 screen 4. Slice 4 of 6.

**User decisions (these override the spec):**
- 2026-11-29 and 2026-12-03:
  - Phases run **Pre-deployment → Deployment → Post-deployment**.
  - The template holds only Pre- and Post-deployment steps, and **only `{{release.version}}`** is substituted.
  - The Deployment phase holds component steps and ad hoc steps.
  - The template is Administrator-only.
- 2026-12-03:
  - **Every destination gets its own full runbook**: Pre-deployment, Deployment and Post-deployment, each copied for that destination and ticked off separately.
  - **Adding a component creates a "Deploy <component name>" step** (title only, with empty instructions) in the Deployment phase of each destination it goes to. That's **all of the release's destinations by default**, or just the ones chosen.
  - **Ad hoc steps** can be added by **Admins, Release Admins and Contributors**.
  - **Scope:** build and edit runbooks in this slice. Step status, progress and auto-refresh are Slice 5.
- Standing rules: no position or sequence numbers in the UI; all UI work goes through `impeccable`; status is written as words.

**Rules this plan derives from those decisions (flagged for review):**
- Ad hoc steps go in the Deployment phase.
- When adding one, you choose its destinations (all by default), and each chosen destination gets its own independent copy.
- **A Contributor can edit or remove only the ad hoc steps they added.**
- **Editing, removing or reordering any other step** (template or component) needs `MANAGE_RELEASES` (Admin or Release Admin).
- A component's destinations can be changed by whoever may remove that entry: its adder, or anyone with `EDIT_ANY_RELEASE_COMPONENT`.

## Global Constraints

- **Branch and PR:**
  - Branch `feature/slice-4-runbooks` off `main`, worked in place.
  - Open a PR; `main` requires the `backend`, `frontend`, `api-types` and `e2e` checks to pass.
  - Before pushing more commits to an existing PR, check it is still OPEN as a separate step.
  - Debug or diagnostic commits never go on the PR branch; use a throwaway draft PR.
- **Commits:** `type(scope): summary`, no trailers.
- **Permissions** (existing; add none):
  - **`MANAGE_RELEASES`:**
    - add or remove a destination and set its planned date;
    - edit, remove or reorder any runbook step.
  - **`ADD_RELEASE_COMPONENTS`:**
    - add an ad hoc step;
    - edit or remove an ad hoc step you added;
    - change the destinations of a component entry you added.
  - **`EDIT_ANY_RELEASE_COMPONENT`:** change any component entry's destinations.
  - **`VIEW`:** read runbooks.
  - A Contributor editing someone else's step, or any template or component step, gets 403 `forbidden`, `"You can only change steps you added."`
- **Read-only releases** (completed or cancelled) reject every write with Slice 3's `release_read_only`. Reuse `lock_release` and `ensure_writable`.
- **Release destinations:**
  - `POST /api/v1/releases/{version}/destinations` `{destination_id, planned_on?: date}` returns 201. The destination must be active, otherwise 422 on `destination_id`, `"Choose an active destination."` A duplicate gives 409 `destination_already_added`, `"<name> is already in this release."`
  - `PATCH /…/destinations/{rd_id}` `{planned_on: date | null}` sets or clears the planned date. Here `null` is allowed and means "clear".
  - `DELETE /…/destinations/{rd_id}` returns 204 and removes its runbook.
  - **Slice 5 guard:** add the comment `# Slice 5: refuse when any of its steps has started` at the delete decision point.
  - Destinations are listed by `lower(destination.name)`.
- **Generation**, when a destination is added to a release:
  1. Copy the **current** template's `pre_deployment` steps in order.
  2. Add a Deploy step for **each component entry that goes to all destinations** (`all_destinations = true`), ordered by `lower(component name)`.
  3. Copy the template's `post_deployment` steps in order.
  - Copied text replaces `{{release.version}}` with the release's version in the title, instructions and notes.
  - Template steps copy `instructions_md` and `notes_md`.
  - Generated steps are ordinary from then on, and later template edits don't change existing runbooks.
- **Component scope:**
  - `POST /…/components` gains an optional `destination_ids: list[UUID]`. Omitted or empty means all destinations (`all_destinations = true`). Otherwise the ids must be destinations of this release (422 on `destination_ids`, `"Choose destinations in this release."`), and the entry is limited to them.
  - On add, a Deploy step is appended to the Deployment phase of each destination the entry goes to.
  - `PUT /…/components/{entry_id}/destinations` `{destination_ids: list[UUID]}` replaces the scope, where empty means all. It adds Deploy steps where they're newly needed and removes the entry's Deploy steps where they no longer apply.
  - Removing a component entry removes all its Deploy steps.
  - A Deploy step keeps `release_component_id` so these follow-ups find it. Its title is `Deploy <component name>` at the time of creation, and stays editable.
- **Runbook steps:**
  - Columns: `id`, `release_destination_id`, `phase` (pre_deployment | deployment | post_deployment), `position` (1..n per destination and phase), `title` (1–200 characters after trimming), `instructions_md` and `notes_md` (0–20,000 each), `source` (template | component | ad_hoc), `release_component_id` (nullable; cascades on entry delete), `added_by` (user), `created_at` (clock_timestamp), `updated_at`, `row_version`.
  - **Messages:** reuse Slice 2's exact title and Markdown messages. `{{…}}` placeholders aren't validated in release steps: the text is ordinary.
  - `GET /api/v1/releases/{version}/runbook` (VIEW) returns `{destinations: [{id, destination:{id,name,code,is_active}, planned_on, phases: {pre_deployment:[step], deployment:[step], post_deployment:[step]}}]}`. Each step is `{id, phase, title, instructions_md, notes_md, source, component:{id,name}|null, added_by:{id,display_name}, row_version}`.
  - `POST /…/runbook/steps` `{title, instructions_md?, notes_md?, destination_ids?: list[UUID]}` adds an ad hoc step. It always goes to the Deployment phase, appended in each chosen destination (empty or omitted means all of the release's destinations). It returns 201 with the created steps. With no destinations: 409 `no_destinations`, `"Add a destination first."`
  - `PATCH /…/runbook/steps/{step_id}` `{row_version, title?, instructions_md?, notes_md?}`. A stale `row_version` gives 409 `stale_row_version`, `"This step was changed by someone else. Reload and try again."` A no-op gives 200 with no audit.
  - `DELETE /…/runbook/steps/{step_id}?row_version=N` returns 204 and closes the gap.
  - `POST /…/runbook/order` `{release_destination_id, phase, ids, expected_ids}` follows Slice 2's order rules exactly. A stale order gives 409 `stale_row_version`; a wrong set gives 422 `invalid_order`, `"The order must list every step exactly once."` Reordering doesn't bump `row_version`.
  - **No cross-phase moves.** Ad hoc steps stay in Deployment. Template steps stay in their phase.
- **Concurrency:** every write locks the release row first (`lock_release`), so generation, scope changes, step writes and cancel serialise.
- **Audit actions** (exact; all with `release_id` and `entity_type="release"`):
  - `release.destination_added` with `{destination: <name>, steps: <count>}`;
  - `release.destination_removed` with `{destination}`;
  - `release.destination_planned` with `{destination, planned_on: {from, to}}`;
  - `release.component_destinations_changed` with `{component, destinations: {from:[names] or "All", to: same}}`;
  - `release.step_added` with `{step: <title>, destinations: [names]}`;
  - `release.step_updated` with a diff plus `{step: <current title>, destination}`;
  - `release.step_removed` with `{step, destination}`;
  - `release.steps_reordered` with `{destination, phase}`.
  - Component adds and removes keep Slice 3's actions. Their auto-created and auto-removed Deploy steps are not audited separately.
- **UI:**
  - **Impeccable for everything:** run `context --target`, read `craft-floor.md`, and follow DESIGN.md.
  - **Display:** no numbers anywhere; phases are written as words; status is written as words.
  - **Reuse** `MarkdownField`, `TabList`, `ConfirmStrip`, the template page's sortable step row and drag handle (generalise them rather than copying), and the held caption.
  - **Screenshots:** stage every state with route interception; never write to the dev DB.

## Review Focus

1. **Destination added after components:** entries with `all_destinations` get a Deploy step, and limited entries don't. Test: Task 2 `test_destination_added_later_gets_all_destination_components_only`.
2. **Scope changes while edited:** if a Deploy step's title was edited, shrinking the entry's scope still removes the step where the entry no longer goes (match by `release_component_id`, never by title). Test: Task 2 `test_scope_change_matches_steps_by_entry_not_title`.
3. **Contributor ownership:**
   - A Contributor edits their own ad hoc step.
   - They get 403 on someone else's ad hoc step, on template steps and on Deploy steps.
   - A Release Admin edits any.
   - Test: Task 3 `test_contributor_changes_only_own_ad_hoc_steps`.
4. **Placeholder substitution** happens once, at copy time: a template step titled `Tag release {{release.version}}` arrives as `Tag release 2523`. A later template edit leaves the release's copy alone. Test: Task 2 `test_template_copy_substitutes_version_and_is_independent`.
5. **Reorder race within one destination and phase:** a stale `expected_ids` (e.g. a Deploy step appended by a concurrent component add) gets 409 and moves nothing. Test: Task 3 `test_reorder_stale_after_component_add_409`.

---

## File structure

```
backend/
  alembic/versions/0008_runbooks.py
  src/release_manager/
    domain/runbooks.py              # Phase reuse, sources, messages, substitution
    domain/audit_actions.py         # + RELEASE_DESTINATION_*, RELEASE_STEP_*, RELEASE_COMPONENT_DESTINATIONS_CHANGED
    models/runbook.py  models/release.py (all_destinations)  models/__init__.py
    services/runbooks.py            # generation, scope, steps, order
    services/release_components.py  # call runbooks on add/remove/scope
    api/runbooks.py  api/schemas/runbooks.py  api/releases.py (component add accepts destination_ids)
  tests/test_runbook_schema.py  tests/test_release_destinations.py  tests/test_release_runbook.py
frontend/src/
  releases/{ReleaseDestinations.tsx, ComponentDestinations.tsx, RunbookTab.tsx, RunbookStepForm.tsx, …tests}
  app/ (generalised sortable step row + handle, shared with admin/template)
  admin/audit/describe.ts
e2e/tests/runbooks.spec.ts
```

---

### Task 1: Runbook schema and rules

**Files:**
- Create: `domain/runbooks.py`, `models/runbook.py`, `alembic/versions/0008_runbooks.py`
- Modify: `models/release.py`, `models/__init__.py`
- Test: `tests/test_runbook_schema.py`

**Interfaces:**
- **`domain.runbooks`:**
  - `class StepSource(StrEnum)`: TEMPLATE, COMPONENT, AD_HOC.
  - `class RunbookPhase(StrEnum)`: PRE_DEPLOYMENT, DEPLOYMENT, POST_DEPLOYMENT. Its values match TemplatePhase plus `"deployment"`.
  - `substitute_version(text, version) -> str`: replaces the exact token `{{release.version}}` only.
  - `deploy_step_title(component_name) -> str` returns `f"Deploy {name}"`.
  - The messages from Global Constraints. Title and Markdown validation reuse `domain/runbook_template.normalize_title` and `check_markdown`.
- **`release_destination`:**
  - Columns: `id`; `release_id` (FK, cascade); `destination_id` (FK, restrict); `planned_on` (Date, nullable); `added_by`; `created_at` (clock_timestamp).
  - Unique `uq_release_destination_release_destination`.
- **`runbook_step`:**
  - The columns per Global Constraints.
  - Check constraints `ck_runbook_step_phase` and `ck_runbook_step_source`.
  - Index `ix_runbook_step_rd_phase_position`.
  - FKs: `release_destination_id` (cascade), `release_component_id` (cascade), `added_by` (restrict).
- **`release_component.all_destinations`:** bool, not null, server default true.
- **`release_component_destination`:** (`release_component_id` cascade, `release_destination_id` cascade), with a composite primary key.
- **Migration:** `0008`, `down_revision="0007"`. Its downgrade drops everything it added.

- [ ] **Step 1: Write the failing tests:**
  - `test_substitute_version` (it replaces every occurrence; `{{ release.version }}` and `{{destination.code}}` are left as they are);
  - `test_deploy_step_title`;
  - `test_phase_and_source_check_constraints`;
  - `test_unique_destination_per_release`;
  - `test_cascades` (deleting a release destination deletes its steps; deleting a component entry deletes its Deploy steps and scope rows);
  - `test_all_destinations_defaults_true`;
  - the ORM-vs-migrations test stays green.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite, ruff, mypy and `alembic check`, plus an upgrade, downgrade, upgrade on the dev DB. Expected: pass.
- [ ] **Step 5: Commit** `feat(runbooks): runbook schema and rules`

### Task 2: Destinations, generation and component scope

**Files:**
- Create: `services/runbooks.py` (generation and scope parts), `api/runbooks.py` (destination routes), `api/schemas/runbooks.py`
- Modify: `services/release_components.py`, `api/releases.py`, `api/schemas/releases.py` (component add accepts `destination_ids`; the entry output gains `all_destinations` and `destinations:[{id,name,code}]`), `domain/audit_actions.py`, `app.py`, `tests/test_audit_coverage.py`
- Test: `tests/test_release_destinations.py`

**Interfaces:**
- `add_destination(db, actor, version, destination_id, planned_on) -> ReleaseDestination` generates the runbook as specified.
- `remove_destination(db, actor, version, rd_id)`.
- `set_planned_on(db, actor, version, rd_id, planned_on)`.
- `add_deploy_steps(db, release, entry, destinations)` and `remove_deploy_steps(db, entry, destinations)`, called by `release_components.add` and `remove` and by the new `set_component_destinations(db, actor, version, entry_id, destination_ids)`.
- `ReleaseOut` gains `destinations: [{id, destination, planned_on}]`.

- [ ] **Step 1: Write the failing tests:**
  - `test_add_destination_generates_pre_deploy_post`;
  - `test_template_copy_substitutes_version_and_is_independent`;
  - `test_destination_added_later_gets_all_destination_components_only`;
  - `test_component_added_with_scope_creates_steps_only_there`;
  - `test_component_scope_change_adds_and_removes_steps`;
  - `test_scope_change_matches_steps_by_entry_not_title`;
  - `test_component_remove_removes_its_steps`;
  - `test_inactive_or_unknown_destination_422`;
  - `test_duplicate_destination_409`;
  - `test_scope_ids_must_be_release_destinations`;
  - `test_planned_on_set_and_clear`;
  - `test_remove_destination_removes_runbook`;
  - `test_read_only_release_rejects_destination_writes`;
  - `test_contributor_scope_only_on_own_entry`;
  - `test_destination_role_matrix`;
  - audit-coverage cases for every new route.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates. Regenerate the API types.
- [ ] **Step 5: Commit** `feat(runbooks): destinations, generation and component scope`

### Task 3: Runbook steps API

**Files:**
- Modify: `services/runbooks.py`, `api/runbooks.py`, `api/schemas/runbooks.py`, `tests/test_audit_coverage.py`
- Test: `tests/test_release_runbook.py`

**Interfaces:**
- `get_runbook`, `add_ad_hoc_step`, `update_step`, `remove_step`, `reorder` (with ownership rules per Global Constraints), and the routes listed there.

- [ ] **Step 1: Write the failing tests:**
  - `test_runbook_lists_destinations_and_phases_in_order`;
  - `test_ad_hoc_step_goes_to_deployment_in_chosen_destinations`;
  - `test_ad_hoc_with_no_destinations_409`;
  - `test_update_step_diff_stale_and_noop`;
  - `test_remove_step_closes_gap`;
  - `test_reorder_within_destination_phase`;
  - `test_reorder_stale_after_component_add_409`;
  - `test_reorder_invalid_order_422`;
  - `test_contributor_changes_only_own_ad_hoc_steps`;
  - `test_read_only_release_rejects_step_writes`;
  - `test_reader_can_view_runbook`;
  - audit-coverage cases.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates. Regenerate the API types.
- [ ] **Step 5: Commit** `feat(runbooks): runbook steps API`

### Task 4: Runbook events in History and the audit log

**Files:**
- Modify: `frontend/src/admin/audit/describe.ts` (and the backend only if a label join is needed)
- Test: `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Sentences** (exact; `<v>` is the release version):
- `release.destination_added`: `<destination> added to release <v>`
- `release.destination_removed`: `<destination> removed from release <v>`
- `release.destination_planned`: `<destination> planned for <date>` (`d MMM yyyy`, local), or `<destination> no longer has a planned date`
- `release.component_destinations_changed`: `<component> now goes to <list or "all destinations">`
- `release.step_added`: `Step "<step>" added to <destinations joined with ", ">`
- `release.step_updated`: `Step "<step>" updated in <destination>`, with change lines (Markdown notes as `Instructions: changed` and `Notes: changed`)
- `release.step_removed`: `Step "<step>" removed from <destination>`
- `release.steps_reordered`: `<Phase> steps reordered in <destination>`

- [ ] **Step 1: Write the failing test:** `describes runbook actions`, covering every sentence above.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the frontend suite. Expected: pass.
- [ ] **Step 5: Commit** `feat(runbooks): readable runbook events`

### Task 5: Destinations and component scope on the release page (Impeccable)

**Files:**
- Create: `frontend/src/releases/ReleaseDestinations.tsx`, `ComponentDestinations.tsx`, tests
- Modify: `ReleaseOverview.tsx`, `ReleaseComponents.tsx`, `api.ts`

**Behaviour:**
- **The Destinations section in Overview** sits in the aside above Links. It lists each destination as `Name (CODE)` with a muted line `Planned for 4 Dec 2026` or `No planned date`.
- **With `manage_releases`:**
  - **Add destination:** a select of the active destinations not yet added, plus a date field (optional) and **Add**. When none are left: `Every active destination is already in this release.`
  - **Per destination:** **Set date** (inline date field, Save and Clear) and **Remove**, which opens a confirm strip: `Remove <name> and its runbook from this release?`
- **Empty:** `No destinations yet.` with the hint `Add where this release deploys to build its runbooks.`
- **Component entries:** the meta line becomes `Added by X · date · All destinations` or `… · EU, AU`.
- **Destinations…** shows when you may change the entry's scope. It opens an inline checkbox group of the release's destinations with the hint `Leave all unticked to deploy to every destination.`, plus Save and Cancel.
- **Adding a component** gets the same optional checkbox group (collapsed under "Choose destinations", defaulting to all).
- Held states and notices (`<name> added.`, `<name> removed.`, `Planned date saved.`, `<component> destinations saved.`) follow the house patterns.

- [ ] **Step 1: Write the failing MSW tests:**
  - `lists destinations with planned dates`;
  - `adds a destination`;
  - `sets and clears a planned date`;
  - `removes a destination after confirmation`;
  - `component entries show their destinations`;
  - `changes a component's destinations`;
  - `adds a component limited to chosen destinations`;
  - `contributor changes destinations only on own entry`;
  - `reader sees no destination controls`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable.
- [ ] **Step 4: Verify:** the suites, lint, typecheck, build, and screenshots at 1440 and 1024 into `.impeccable/review/slice4-destinations/`.
- [ ] **Step 5: Commit** `feat(web): release destinations and component scope`

### Task 6: Runbook tab (Impeccable)

**Files:**
- Create: `frontend/src/releases/RunbookTab.tsx`, `RunbookStepForm.tsx`, tests
- Modify: `ReleasePage.tsx` (a third tab, **Runbook**, between Overview and History), and the generalised sortable row and handle in `app/`, shared with `admin/template`

**Behaviour:**
- **Destination switcher:** a row of tabs, one per destination (`EU`, `AU`, `US`: the codes, with the full name as the tab's accessible label). A real tablist. With no destinations: `No runbooks yet.` and `Add a destination on the Overview tab to build its runbook.`
- **Each destination's runbook:** three phase sections in order, **Pre-deployment**, **Deployment** and **Post-deployment**, using the template page's phase-section look. Rows are sortable within their phase, with no numbers.
  - **Each row:** a drag handle (when the user may reorder), the title, the Markdown instructions (folding as on the template page), and a muted source line: `From the template`, `Deploys <component>` or `Added by <name>`. It has **Edit** and **Remove** when the user may change that step.
- **Add step:** at the foot of Deployment, **Add step** (with `add_release_components`). It opens a form with Title, Instructions (MarkdownField), Notes (MarkdownField), and a **Destinations** checkbox group defaulting to every destination, with the hint `Adds a separate copy to each destination.`
- **Edit:** the same form without destinations, editing one step. Its held behaviour matches the template page.
- **Remove:** a confirm strip under the row: `Remove "<title>" from <destination>?`
- **Reorder:** drag or keyboard within a phase, with announcements naming steps (no positions). A stale order shows Reload.
- **Read-only releases** show runbooks without controls.

- [ ] **Step 1: Write the failing MSW tests:**
  - `shows a runbook per destination with three phases`;
  - `source lines name where each step came from`;
  - `adds an ad hoc step to chosen destinations`;
  - `edits a step`;
  - `removes a step after confirmation`;
  - `reorders within a phase by keyboard`;
  - `contributor sees edit controls only on their own ad hoc steps`;
  - `read-only release shows no controls`;
  - `no destinations shows the empty state`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable.
- [ ] **Step 4: Verify:**
  - the suites, lint, typecheck and build;
  - the template page tests still pass after the generalisation;
  - screenshots at 1440 and 1024 into `.impeccable/review/slice4-runbook/` (three destinations, realistic steps, the add form, the edit form, the remove confirm, the contributor view, read-only, empty).
- [ ] **Step 5: Commit** `feat(web): release runbook tab`

### Task 7: E2E and design check

**Files:** Create `e2e/tests/runbooks.spec.ts`.

- [ ] **Step 1: Write the spec:**
  1. The Admin sets up the template (pre-deployment `Backup current code`, post-deployment `Smoke test {{release.version}}`), destinations EU and AU, the component Email Service, and a Contributor.
  2. The Admin creates release 2524, adds EU and AU, and adds Email Service (all destinations).
  3. The Runbook tab shows, for EU, `Backup current code`, `Deploy Email Service` and `Smoke test 2524` in their phases, and the same for AU.
  4. The Admin limits Email Service to EU: the AU runbook no longer has its Deploy step.
  5. The Contributor adds the ad hoc step `Update IIS config` to EU only. They can edit it, and see no Edit on `Backup current code`.
  6. The Admin reorders EU's Deployment phase by keyboard, and the order holds after a reload.
  7. History shows `EU added to release 2524` and `Step "Update IIS config" added to EU`.
- [ ] **Step 2: Run** `./scripts/e2e.sh`. Expected: `5 passed`, three times in a row. Then check `/readyz`.
- [ ] **Step 3: Impeccable finish review** (run by the controller on fresh screenshots), then the documenter.
- [ ] **Step 4: Commit** `test(e2e): runbooks flow`, then open the PR.

---

## Done when
- The PR is green on the 4 required checks.
- At http://localhost:5173 a Release Admin can choose a release's destinations and see each destination's runbook generated from the template and its components.
- Contributors add ad hoc steps and edit only their own.
- Everyone can read runbooks.
- No numbers appear anywhere.
- The finish review says `ship`.

---

## Additions (user decisions, 2026-12-04)

### Task 8a: Backend — one-step create, explicit scope, Deploy-step removal sync

**Decisions:**
1. **One-step create.** `POST /api/v1/releases` accepts, alongside `version`, `git_branch` and `summary_md`:
   - `destination_ids: [catalogue destination ids]` (optional, default `[]`);
   - `components: [{component_id, all_destinations: bool = true, destination_ids: [catalogue destination ids] = []}]` (optional, default `[]`).

   **One transaction:** create the release; add each destination (this generates Pre and Post from the current template); then add components in `lower(name)` order, each appending its Deploy steps. Any error rolls everything back.

   **Validation** (422 `validation_error`, with the exact field paths):
   - `destination_ids` must be active destinations. A duplicate or inactive one gives `destination_ids`: "Choose active destinations."
   - Each component must be active: `components.<i>.component_id`, "Choose an active component."
   - No duplicates: `components.<i>.component_id`, "Each component can be added once."
   - A limited component's `destination_ids` must be a subset of the release's `destination_ids`: `components.<i>.destination_ids`, "Choose destinations in this release."

   **Audit:** `release.created`, then the existing `release.destination_added` and `release.component_added` events (and `component_destinations_changed` is not used here).
2. **Explicit scope.** Component scope is `{all_destinations: bool, destination_ids: [...]}` everywhere:
   - on add-component (Slice 3 route);
   - on `PUT …/components/{entry_id}/destinations`;
   - on create.

   `all_destinations=true` ignores `destination_ids`. `all_destinations=false` with `[]` means it goes nowhere. **An empty list no longer means All.** Audit `destinations.from/to` stays `"All"` or a list of names; `[]` is a valid "to".
3. **Deploy-step removal syncs the scope.** `DELETE …/runbook/steps/{id}` on a `source=component` step also removes that destination from the entry:
   - an `all_destinations` entry becomes limited to the release's other destinations;
   - a limited entry drops that destination.

   Audit both `release.step_removed` and `release.component_destinations_changed`. Permission stays `MANAGE_RELEASES`.

**Tests:**
- `test_create_with_destinations_and_components_builds_runbooks`
- `test_create_component_limited_to_some_destinations`
- `test_create_is_atomic_on_bad_component`
- `test_create_validation_paths`
- `test_scope_all_flag_and_empty_means_nowhere`
- `test_removing_deploy_step_narrows_all_entry`
- `test_removing_deploy_step_from_limited_entry`
- audit-coverage, updated
- regenerate the API types

**Commit:** `feat(runbooks): one-step create, explicit scope, deploy removal sync`

### Task 8b: Frontend — create form, truthful checkboxes, remove copy (Impeccable)

1. **Create release form:**
   - Version, Git branch, Summary (optional, MarkdownField).
   - **Destinations:** a checkbox group of active destinations.
   - **Components:** a picker plus **Add** builds a pending list. Each row shows the component name and its scope line, a **Destinations…** toggle for its own checkbox group (only the ticked release destinations, all ticked by default), and **Remove**.
     - Unticking a release destination removes it from every component's selection.
     - A component's boxes all ticked sends `all_destinations: true`. Some ticked sends a limited list. None ticked sends `all_destinations: false, destination_ids: []`.
   - **Create release** sends one request. Nested field errors are mapped to their rows.
2. **Truthful checkboxes everywhere** (Overview scope editor and add-component):
   - An `all_destinations` entry shows **every box ticked**.
   - All ticked sends `all_destinations: true`; anything else is limited; none means nowhere.
   - The hint: `Ticking every destination includes ones added later.`
   - Remove the old "leave all unticked" hint and the "goes to no destinations" warning line. The entry meta still reads `Goes to no destinations` when that's the case.
3. **Runbook remove confirm for Deploy steps:** `Remove "<title>" from <destination name>? <Component> will no longer go to <destination name>.` After removal, the Overview entry's meta updates.
4. **Tests:** cover the create form flows, checkbox truthfulness, and the remove copy. Update the existing tests for the new semantics.

**Commit:** `feat(web): one-step release creation and truthful destination checkboxes`

### Task 8c: E2E update

- Update `runbooks.spec.ts` (and `releases.spec.ts` if it creates releases through the form) to create the release with destinations and a component in the one-step form.
- Assert that removing a Deploy step from one destination updates the component's destinations on the Overview.
- Use the new checkbox semantics.
- Expect `5 passed`, three times in a row.

**Commit:** `test(e2e): one-step create and deploy removal sync`

### Task 9: A calmer release page: edit per section (Impeccable; user decision, 2026-12-04)

The user said the release page is "a little too busy… too many buttons, a little all over the place". The chosen direction is **Edit per section**.

- **Overview:**
  - **Components, Destinations and Links** show content only by default.
  - Each section heading has one quiet **Edit** button (accessible name `Edit components` / `Edit destinations` / `Edit links`; `aria-expanded` controls the section's tools).
  - Pressing it reveals that section's controls: the add pickers and forms, the per-row Destinations…, Set date, Edit and Remove. The button then reads **Done** (accessible name `Done editing components`, and so on).
  - Done hides the controls and closes any open sub-form. If a sub-form is dirty, the held-caption rule applies.
- **Runbook tab:**
  - Each destination's runbook shows its steps only (title, source line, instructions).
  - One **Edit runbook** button (top of that destination's panel) reveals the drag handles, each step's Edit and Remove, and **Add step**. Done hides them.
  - Edit mode is per destination tab.
- **Unchanged:** **Edit release** (page head) and **Cancel release** / **Reopen** (danger group at the foot).
- **Visibility:**
  - Show a section's Edit only if the user can change something in it.
  - Components: `add_release_components`, or any removable entry.
  - Destinations: `manage_releases`.
  - Links: `manage_releases`.
  - Runbook: `add_release_components` or `manage_releases`.
  - Read-only releases and Readers see no Edit buttons.
- **Rules:** no numbers; Impeccable for everything; reuse the house quiet button style. The held caption and ConfirmStrip behave as before inside edit mode.
- **Tests:**
  - every section starts with no row controls;
  - Edit reveals them and Done hides them;
  - permission-based visibility of each Edit;
  - an existing flow (add a component, set a date, remove a link, reorder, add a step) works after pressing Edit.
  - Update the existing tests to press Edit first.
- **Screenshots** at 1440 and 1024: the Overview at rest, each section in edit mode, the Runbook at rest and in edit mode, and the Contributor and Reader views.
- **Commit:** `feat(web): edit per section on the release page`

(Task 8c then runs after Task 9 and presses Edit where needed.)
