# Release Manager — Slice 2: Global Runbook Template Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Administrators and Release Admins maintain the single global runbook template: the release-wide steps every release shares, split into a **Pre-deployment** and a **Post-deployment** phase. They can add, edit and remove steps, move a step between phases, write Markdown instructions and notes with a live preview, and drag steps into order within a phase. Every change is audited.

**Architecture:** This follows the Slice 1 patterns:
- `models` plus an Alembic migration;
- `services/runbook_template.py`, which flushes and audits but never commits;
- `api/runbook_template.py`, whose handlers commit;
- `api/schemas/runbook_template.py` (Pydantic, `extra="forbid"`);
- the audit-coverage and route-auth gates;
- a React page under `frontend/src/admin/template/`, built from existing DESIGN.md components.

There are two new frontend dependencies: Markdown rendering (`react-markdown` + `rehype-sanitize`) and accessible drag-and-drop (`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`).

**Tech Stack:** As before (FastAPI, SQLAlchemy 2.0 sync, Alembic, Postgres 16, React 19 + TS + Vite, TanStack Query, Vitest + MSW, Playwright), plus the dependencies above.

**Spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md` §3 (TemplateStep, placeholders). Slice 2 of 6.

**User decisions, 2026-11-29 (these override the spec):**
- The global template is not tied to any release or region. It holds **only release-wide steps** shared by all releases. Per-destination steps are **not** in the global template, so template steps have no scope and no destinations. They come from two other sources, built in later slices: (1) each component added to a release generates a step such as "Deploy Email Service"; (2) ad hoc steps added to a single release's runbook by an admin or runbook admin (e.g. "Update IIS config"). Neither touches this slice.
- The template is split into **phases**: `pre_deployment` and `post_deployment` hold the template steps. The deployment phase between them is where component and ad hoc steps go; it holds no template steps, so it isn't stored here, but the page shows where it falls.
- Template writes are allowed for **Administrator and Release Admin** (the "runbook admins").
- No owner label for now.
- Reordering by drag handle plus keyboard.
- Write/Preview Markdown editing.
- No position numbers anywhere (DESIGN.md Don't).

## Global Constraints

- **Branch and PR:** branch `feature/slice-2-runbook-template` off `main`, worked in place. Open a PR; `main` requires the `backend`, `frontend`, `api-types` and `e2e` checks to pass and the branch to be up to date. Before pushing more commits to an existing PR, check it is still OPEN as a separate step.
- **Commits:** `type(scope): summary`, no trailers.
- **Permissions:** reads need `Permission.VIEW`. Every write needs a new `Permission.MANAGE_TEMPLATE`, granted to Administrator and Release Admin only. The page and its nav link are gated on `manage_template`.
- **One global template:** there is no template entity, only `template_step` rows, each in a phase and ordered within it.
- **Phases:** `class TemplatePhase(StrEnum)`, `PRE_DEPLOYMENT = "pre_deployment"`, `POST_DEPLOYMENT = "post_deployment"`. UI labels are `Pre-deployment` and `Post-deployment`. Every step has exactly one phase (required on create).
- **Step fields:**
  - `title`: 1–200 characters after trimming; message `"Use 1–200 characters."`
  - `instructions_md` and `notes_md`: 0–20,000 characters each; message `"Use at most 20,000 characters."` Neither is trimmed.
- **Placeholders:** the only one allowed in template steps is `{{release.version}}`. It's substituted when a release's runbook is generated (Slice 4), not here. Checked in the title, instructions and notes, with a 422 on that field:
  - `{{destination.code}}` gets `"{{destination.code}} can't be used here: global template steps run once per release."`
  - any other `{{…}}` gets `"Unknown placeholder {{<name>}}. Use {{release.version}}."`, with the name exactly as typed.
- **Ordering:**
  - Order is stored as `position` (int, always 1..n **within each phase**).
  - A new step goes at the end of its phase, or straight after `after_step_id` when that is given. `after_step_id` must be in the same phase, otherwise 422 on `after_step_id`: `"Choose a step in the same phase."`
  - Changing a step's phase in a PATCH moves it to the end of the new phase and closes the gap in the old one.
  - `POST /api/v1/runbook-template/order` takes `{phase, ids, expected_ids}` and reorders that phase only:
    - both lists are bounded at 500;
    - `ids` must be exactly the phase's full set, otherwise 422 `invalid_order` `"The order must list every step exactly once."`;
    - if `expected_ids` doesn't match the current order: 409 `stale_row_version` `"This was changed by someone else. Reload and try again."`;
    - one audit event if the order changed, none otherwise.
- **Conflicts:** `stale_row_version` uses the exact message above for PATCH and DELETE too. `row_version` starts at 1 and goes up by 1 on every effective change. A no-op PATCH gets 200 with no audit and no increment. An explicit `null` in a PATCH gets 422.
- **Delete is real** (releases keep their own copies). `DELETE /api/v1/runbook-template/steps/{step_id}?row_version=N` returns 204, audits `template_step.removed` with `changes={"title": …}`, and closes the position gap.
- **Audit actions** (exact):
  - `template_step.created`, `template_step.updated` and `template_step.removed`, with `entity_type="template_step"` and `entity_id=str(id)`;
  - `template.reordered`, with `entity_type="template_step"`, `entity_id=None` and `changes={"phase": "pre_deployment"|"post_deployment", "order":{"from":[titles…],"to":[titles…]}}`.
- **Markdown safety:**
  - render with `react-markdown` plus `rehype-sanitize`, with raw HTML off;
  - only `http:`, `https:` and `mailto:` links are allowed;
  - links open in a new tab with `rel="noopener noreferrer"`;
  - code blocks are styled with existing tokens;
  - the CSP stays `default-src 'self'`, and the production image must show no CSP violations on this page.
- **UI:** all UI work goes through `impeccable`:
  - run `context --target`, and read `reference/craft-floor.md` before editing;
  - follow DESIGN.md and its tokens;
  - **no position or step numbers**, no kicker labels, no glyph icons. The drag handle is an authored SVG in ink stroke with the accessible name `Reorder <title>`.
  - Verify with screenshots at 1440×900 and 1024×768 against http://localhost:5173.

## Review Focus

1. **Typos in placeholders.** `{{release.versoin}}` and `{{ release.version }}` with inner spaces are rejected as unknown, with the name shown exactly as typed. Test: Task 2 `test_unknown_placeholder_rejected`.
2. **Destination placeholders pasted from the old sheet.** `db_deploy-LIVE_{{destination.code}}` gets the dedicated message, not the generic unknown one. Test: Task 2 `test_destination_placeholder_rejected`.
3. **Concurrent edits to order.** A stale `expected_ids` gets 409, with nothing moved and no audit. That includes a step deleted by someone else since the page loaded. Tests: Task 2 `test_reorder_stale_409` and `test_reorder_after_concurrent_delete_409`.
4. **Hostile Markdown.** `[x](javascript:alert(1))`, raw `<script>` and `<img onerror>` render as text or are removed. Test: Task 4 `sanitizes hostile markdown`.
5. **Moving a step between phases.** It lands at the end of the new phase. Both phases stay gap-free (1..n), and the audit diff shows the phase change. Test: Task 2 `test_phase_change_moves_to_end_and_closes_gap`.
6. **Keyboard reordering.** Space picks a step up, the arrow keys move it, Space drops it, and one order request is sent. The live region announces the move without numbers. Test: Task 5 `reorders with the keyboard`.

---

## File structure

```
backend/
  alembic/versions/0005_runbook_template.py
  src/release_manager/
    domain/runbook_template.py      # field limits, messages, placeholder validation
    domain/audit_actions.py         # + TEMPLATE_STEP_*, TEMPLATE_REORDERED
    domain/roles.py                 # + MANAGE_TEMPLATE (Administrator, Release Admin)
    models/template_step.py  models/__init__.py
    services/runbook_template.py
    api/runbook_template.py  api/schemas/runbook_template.py
    api/audit.py                    # entity_label for template_step (title); "*" prefix filter
    app.py                          # include router
  tests/test_template_schema.py  tests/test_runbook_template.py
  tests/test_audit_coverage.py (Context + cases)  tests/catalogue_helpers.py (write cases)
  tests/test_audit_api.py
frontend/src/
  app/Markdown.tsx  app/Markdown.test.tsx          # safe renderer, reused by later slices
  admin/template/{api.ts,TemplatePage.tsx,StepForm.tsx,SortableStep.tsx,TemplatePage.test.tsx}
  admin/audit/describe.ts  admin/audit/AuditLogPage.tsx (filter option)
  app/nav.ts  app/App.tsx  app/base.css (only for missing patterns)
e2e/tests/template.spec.ts
```

---

### Task 1: Template schema and domain rules

**Files:**
- Create: `domain/runbook_template.py`, `models/template_step.py`, `alembic/versions/0005_runbook_template.py`
- Modify: `models/__init__.py`
- Test: `tests/test_template_schema.py`

**Interfaces:**
- `domain.runbook_template`:
  - `TITLE_MAX = 200`, `MARKDOWN_MAX = 20_000`, `ALLOWED_PLACEHOLDERS = frozenset({"release.version"})`;
  - `TemplatePhase` (see Global Constraints);
  - the messages from Global Constraints;
  - `class InvalidTemplateText(ValueError)` with a `field: str` attribute;
  - `normalize_title(raw) -> str`;
  - `check_markdown(raw, *, field) -> str`, which enforces the length limit and does not trim;
  - `check_placeholders(text, *, field) -> None`. It uses the regex `\{\{([^{}]*)\}\}`. Each match must be exactly a name in `ALLOWED_PLACEHOLDERS`, with no surrounding spaces. `destination.code` gets its own message. It raises `InvalidTemplateText`.
- `TemplateStep` (table `template_step`):
  - `id` (UUID pk), `phase: str(32)` (check `ck_template_step_phase`), `position: int` (not null), `title: str(200)`, `instructions_md: Text` (default ""), `notes_md: Text` (default "");
  - `created_at`, `updated_at`, `row_version`;
  - index `ix_template_step_phase_position` on `(phase, position)`. It's not unique, because renumbering passes through duplicates; the service keeps positions gap-free.
- `Permission.MANAGE_TEMPLATE = "manage_template"`, added to Administrator and Release Admin in `domain/roles.py`.
- Migration `0005` has `down_revision="0004"`; its downgrade drops the table.

- [ ] **Step 1: Write the failing tests:**
  - `test_placeholder_rules`:
    - `{{release.version}}` passes;
    - `{{destination.code}}` raises the destination message;
    - `{{release.versoin}}` and `{{ release.version }}` raise the unknown message with the name exactly as typed;
    - text without braces passes.
  - `test_title_and_markdown_limits`.
  - `test_phase_check_constraint`.
  - `test_manage_template_roles`: only Administrator and Release Admin have it.
  - `test_orm_metadata_matches_migrations` stays green.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backend suite, ruff, mypy and `alembic check`, plus an upgrade, downgrade, upgrade on the dev DB. Expected: pass.
- [ ] **Step 5: Commit** `feat(template): runbook template schema and rules`

### Task 2: Runbook template API

**Files:**
- Create: `services/runbook_template.py`, `api/runbook_template.py`, `api/schemas/runbook_template.py`
- Modify: `domain/audit_actions.py`, `app.py`, `tests/test_audit_coverage.py`
- Test: `tests/test_runbook_template.py`

**Interfaces:**
- `TemplateStepOut` is `{id, phase, title, instructions_md, notes_md, row_version}`. It has no `position` field: order is the list order within each phase.
- `CreateTemplateStepRequest {phase, title, instructions_md="", notes_md="", after_step_id: UUID | None = None}`.
- `UpdateTemplateStepRequest {row_version, phase?, title?, instructions_md?, notes_md?}`. Explicit nulls give 422.
- `ReorderTemplateRequest {phase, ids, expected_ids}`, with `max_length=500` on each list.
- **Validation:** domain errors map to a 422 on the matching field (`title`, `instructions_md` or `notes_md`), using the Slice 1 `_friendly` BeforeValidator pattern so messages come through word for word.
- **Routes** (prefix `/api/v1/runbook-template`):
  - `GET /steps` (VIEW) returns all steps, pre-deployment first, each phase by position.
  - `POST /steps` returns 201.
  - `PATCH /steps/{step_id}`.
  - `DELETE /steps/{step_id}?row_version=N` returns 204.
  - `POST /order` returns the list.
  - The writes need MANAGE_TEMPLATE. An unknown id gets 404.
- **Service behaviour:**
  - Create with `after_step_id` shifts the later positions in that phase by 1. An unknown `after_step_id` gets 422 on `after_step_id`, `"That step no longer exists. Reload and try again."`
  - Delete closes the gap in its phase. A phase change appends to the new phase and closes the old gap.
  - Every write locks all `template_step` rows `FOR UPDATE ORDER BY id` before changing positions, so writes serialise.
  - Reorder works on one phase, following the Slice 1 destinations-reorder pattern: expected_ids check against that phase's current order, renumber, audit only when changed.
- **Audit:**
  - `template_step.created` changes are `{title, phase}`.
  - `template_step.updated` changes come from `audit.diff` over phase, title, instructions_md and notes_md.
  - `template_step.removed` changes are `{title}`.
  - `template.reordered` changes are from/to title lists.
- **Gates:**
  - The audit-coverage `Context` gains `template_step` and `other_template_step`, both in `pre_deployment`. Add cases for create, update, delete (with `row_version` in the query) and reorder (a swap with `expected_ids`).
  - A role matrix test: the four writes return 403 for Contributor and Reader, and succeed for Administrator and Release Admin.

- [ ] **Step 1: Write the failing tests:**
  - `test_create_appends_and_lists_in_order`;
  - `test_create_after_step_inserts`;
  - `test_create_after_unknown_step_422`;
  - `test_create_after_step_in_other_phase_422`;
  - `test_list_groups_pre_deployment_first`;
  - `test_phase_change_moves_to_end_and_closes_gap`;
  - `test_reorder_only_touches_its_phase`;
  - `test_update_audits_diff_and_bumps_version`;
  - `test_noop_update_writes_nothing`;
  - `test_stale_row_version_409` (patch and delete);
  - `test_delete_closes_gap_and_audits`;
  - `test_unknown_placeholder_rejected`;
  - `test_destination_placeholder_rejected`;
  - `test_reorder`;
  - `test_reorder_stale_409`;
  - `test_reorder_after_concurrent_delete_409`;
  - `test_reorder_invalid_order_422`;
  - `test_reorder_unchanged_writes_no_audit`;
  - `test_template_writes_need_manage_template` (the role matrix above).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backend suite and gates, plus ruff and mypy. Regenerate the API types. Expected: pass.
- [ ] **Step 5: Commit** `feat(template): runbook template API`

### Task 3: Template events in the audit log

**Files:**
- Modify: `api/audit.py`, `frontend/src/admin/audit/describe.ts`, `frontend/src/admin/audit/AuditLogPage.tsx`, the generated types
- Test: `tests/test_audit_api.py`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Backend changes in `api/audit.py`:**
- An outer join for `entity_type == "template_step"`, giving `entity_label = template_step.title` (added to the coalesce).
- The `action` filter treats a trailing `*` as a prefix wildcard (`template*` matches any action starting with `template`). The existing "ends in `.`" prefix rule stays as it is.

**Sentences** (exact; `<title>` is `entity_label`, falling back to `changes.title` and then `a template step`):
- `template_step.created`: `Template step "<title>" added to <Phase>` (`Pre-deployment` or `Post-deployment`)
- `template_step.updated`:
  - title only: `Template step renamed: "<from>" → "<to>"`
  - phase only: `Template step "<title>" moved to <Phase>`
  - otherwise: `Template step "<title>" updated`, with the usual change lines (phase shown with its label). For long Markdown fields, show `instructions changed` / `notes changed` instead of from → to.
- `template_step.removed`: `Template step "<title>" removed`, from `changes.title`, because the row is gone.
- `template.reordered`: `<Phase> steps reordered` (e.g. `Pre-deployment steps reordered`). The sentence stands alone, with no change lines.

`ACTION_OPTIONS` gains `{ value: "template*", label: "Runbook template changes" }`.

- [ ] **Step 1: Write the failing tests:** backend `test_template_events_carry_entity_label` and `test_action_star_prefix`; frontend `describes template actions`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: pass.
- [ ] **Step 5: Commit** `feat(audit): readable runbook template events`

### Task 4: Safe Markdown renderer

**Files:**
- Create: `frontend/src/app/Markdown.tsx`, `frontend/src/app/Markdown.test.tsx`
- Modify: `frontend/package.json` (add `react-markdown`, `rehype-sanitize`), `app/base.css` (`.markdown` typography using existing tokens: paragraphs, lists, inline `code`, `pre` blocks on stone-deep with hairline, links in violet with an underline offset)

**Interfaces:** `<Markdown source: string className?: string />`. It allows only http, https and mailto links, which open in a new tab with `rel="noopener noreferrer"`. Raw HTML is skipped. It is wrapped in `div.markdown`.

- [ ] **Step 1: Write the failing tests:**
  - `renders lists, inline code and code blocks`;
  - `sanitizes hostile markdown`: no `<script>`, the `javascript:` link has no href, `<img onerror>` doesn't render as an element;
  - `opens links safely`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, then `npm run build`. Expected: pass.
- [ ] **Step 5: Commit** `feat(web): safe markdown renderer`

### Task 5: Runbook template page (Impeccable)

**Files:**
- Create: `frontend/src/admin/template/{api.ts,TemplatePage.tsx,StepForm.tsx,SortableStep.tsx,TemplatePage.test.tsx}`
- Modify: `app/nav.ts` (`{ to: "/admin/template", label: "Runbook template", description: "The steps every release shares.", permission: "manage_template" }`, placed after Destinations), `app/App.tsx` (route gated on `manage_template`), `package.json` (`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`)

**Behaviour:**
- **Page head:** Noto Serif title **Runbook template** and the lede "The steps every release shares, in the order they run. Changes apply to releases created afterwards."
- **Phases:** the page has three sections in run order, each headed by a Poppins section heading (`h2`):
  - **Pre-deployment:** its template steps, then a quiet **Add pre-deployment step** button.
  - **Deployment:** no steps here. A single muted line: `Component deploy steps and one-off steps go here, in each release's runbook.` This shows where they fall without pretending they're editable here.
  - **Post-deployment:** its template steps, then a quiet **Add post-deployment step** button.
  - There is no page-level primary button; the add buttons belong to their phases.
- **Within each phase, the list is the order:**
  - Each step is a row. From left to right: an SVG drag handle (accessible name `Reorder <title>`), the title (Poppins 500) with its instructions rendered by `<Markdown>` beneath, and finally **Edit**.
  - Long instructions collapse behind a quiet **Show instructions** toggle (a button with `aria-expanded`) once they exceed about 4 lines.
  - If a step has notes, a muted `Has notes` line sits under the instructions.
  - Dashed rules between rows. **No numbers.**
- **Drag-and-drop (dnd-kit):**
  - PointerSensor and KeyboardSensor with `sortableKeyboardCoordinates`.
  - The announcements name the steps: `Picked up <title>.`, `<title> moved after <other>.`, `<title> dropped.` (no positions).
  - Each phase is its own sortable context. Dragging only reorders within a phase; moving a step between phases is done with the edit form's **Phase** choice.
  - On drop, send one `POST /order` with `phase`, `ids` (the new order) and `expected_ids` (that phase's order on screen). Show a 409 stale as an alert with **Reload**.
  - While the open edit form is dirty, or a write is pending, the handles are `aria-disabled` and dragging is blocked, with the caption `Save or cancel your changes first.`
  - After a drop, keep focus on the moved step's handle.
- **Step form** (inline panel, for add and edit):
  - `Field` **Title**.
  - **Instructions** and **Notes**, each with **Write** / **Preview** tabs (a real tablist with roving focus; Preview renders `<Markdown>`; an empty preview says `Nothing to preview.`).
  - Under Instructions, the hint `Use {{release.version}} for the release's version.`
  - **Phase** radio group, `Pre-deployment` / `Post-deployment`, preset from the add button used. On edit, changing it moves the step to the end of the other phase; the hint says so: `Moves the step to the end of that phase.`
  - On Add: a **Place after** select whose options are `At the end` (default) plus each step title in the chosen phase.
  - **Save** and **Cancel**.
  - Field errors come from the server (`fields[].field` maps to the input; a Markdown field with an error switches to its Write tab). The client checks only that the title is not blank.
- **Remove:**
  - In the edit panel, a separate `.danger-group` (role group `Actions for <title>`) holds `Remove step` (`btn-danger-quiet btn-small`). It is held while dirty.
  - Clicking it swaps to the inline confirm: `Remove "<title>" from the template?` with **Remove** (danger) and **Keep**. No modal.
- **Empty phase:** `No pre-deployment steps yet.` / `No post-deployment steps yet.`, muted, above that phase's add button.
- **Notices** (always-present `role="status"`): `"<title>" was added.`, `"<title>" was saved.`, `"<title>" was removed.`, and `Order saved.`

- [ ] **Step 1: Write the failing tests** (MSW):
  - `lists steps in order with rendered instructions and no numbers`;
  - `shows pre-deployment, deployment and post-deployment sections in order`;
  - `adds a step after a chosen step`;
  - `adds a post-deployment step from its section`;
  - `moves a step to the other phase from the edit form`;
  - `shows server placeholder errors on the right field`;
  - `previews markdown in the Preview tab`;
  - `removes a step after inline confirmation`;
  - `reorders with the keyboard` (focus the handle, press Space, ArrowDown, Space; assert one order request with the right phase, ids and expected_ids, and the announcement text);
  - `holds reordering while the form is dirty`;
  - `shows Reload on a stale order`;
  - `Runbook template link only with manage_template` (App test).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable.
- [ ] **Step 4: Verify:**
  - lint, typecheck, prettier, tests and build;
  - screenshots at 1440 and 1024 into `.impeccable/review/slice2-template/`:
    - both phases with about 6 realistic steps from the old sheet (e.g. pre-deployment "Backup current code" and "Tag release {{release.version}}" with a code block; post-deployment "Smoke test" and "Notify support"), with the deployment marker between them;
    - the add panel showing a Preview tab;
    - the inline remove confirm;
    - a placeholder error;
    - an empty post-deployment phase (use route interception rather than DB writes).
  - `impeccable detect frontend/src/admin/template frontend/src/app/Markdown.tsx`.
- [ ] **Step 5: Commit** `feat(web): runbook template page`

### Task 6: E2E and design check

**Files:** Create `e2e/tests/template.spec.ts`.

- [ ] **Step 1: Write the spec:**
  1. The admin signs in and opens Runbook template.
  2. Under Pre-deployment they add "Backup current code", then "Tag release {{release.version}}" with instructions containing a code block. The Preview shows the code.
  3. Under Pre-deployment they add "Notify support".
  4. They use the keyboard to move "Notify support" above "Tag release {{release.version}}". The order holds after a reload.
  4a. They edit "Notify support" and change its phase to Post-deployment. It now appears under Post-deployment.
  5. Typing `{{destination.code}}` in a step's instructions shows the destination-placeholder error.
  6. They remove "Backup current code" through the inline confirm.
  7. The audit log, filtered to "Runbook template changes", shows `Pre-deployment steps reordered`, `Template step "Notify support" moved to Post-deployment` and `Template step "Backup current code" removed`.
- [ ] **Step 2: Run** `./scripts/e2e.sh`. Expected: `3 passed`. Then check `/readyz`.
- [ ] **Step 3: Impeccable finish review**, run by the controller. Apply the fixes in one batch. Run the documenter only if the system changed (for example the new `.markdown` styles and the Write/Preview tabs).
- [ ] **Step 4: Commit** `test(e2e): runbook template flow`, then open the PR.

---

## Done when
- The PR is green on the 4 required checks.
- An Administrator or Release Admin can build the global runbook template's pre-deployment and post-deployment phases at http://localhost:5173, and every change reads correctly in the audit log.
- Markdown is safe.
- Reordering works by pointer and keyboard, with no numbers anywhere.
- The finish review says `ship`.
