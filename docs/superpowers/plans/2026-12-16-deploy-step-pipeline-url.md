# Azure DevOps Pipeline URL on Deploy Steps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each destination's Deploy step for an Azure DevOps component carries an optional pipeline URL. Admins and Release Admins set it in runbook edit mode, and everyone can open it in a new tab from the step row.

**Architecture:** A `pipeline_url` text column on `runbook_step`, set through the existing step PATCH (`update_step` → `save_step_text`), so the stale check, permissions, read-only check and audit diff come for free. `StepComponentOut` gains `deployment_method` so the client knows which steps take the field. The frontend adds one field to `RunbookStepForm` and a link (or a "No pipeline link" note) in the step row's title line.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, pydantic; React + TypeScript, TanStack Query, Vitest + Testing Library + MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-deploy-step-pipeline-url-design.md`

**Branch:** `feature/deploy-step-pipeline-url` (plain feature branch, no worktree).

## Global Constraints

- Only Deploy steps (`source == "component"`) whose component has `deployment_method == "azure_devops_pipeline"` take or show a URL. Template steps, ad hoc steps, Bamboo components and components with no method get neither the field nor the row link.
- Storage: `runbook_step.pipeline_url TEXT NOT NULL DEFAULT ''`. `''` means no URL.
- URL rules are the same as release links (`normalize_link_url` in `domain/releases.py`): trimmed, no whitespace, `http`/`https` with a host, at most 2,000 characters, message "Enter a link starting with http:// or https://.", code `url_invalid`. A blank or whitespace-only value clears it.
- PATCH body: omitting `pipeline_url` leaves it unchanged, an explicit `null` is a `422`, and `""` clears.
- Refusal copy (a `422` with `fields: [{"field": "pipeline_url", ...}]`): "Only Deploy steps for Azure DevOps components take a pipeline URL." Clearing (`""`) is never refused.
- Editors: unchanged. `_ensure_may_change` (only `manage_releases` holders, for non-ad-hoc steps) and `ensure_writable` (read-only releases) already apply.
- Audit: the existing `release.step_updated` event, with `pipeline_url` in `changes`. A no-op writes nothing.
- UI copy:
  - Field label "Azure DevOps Pipeline URL", with the hint "Link to this destination's run for this release."
  - Row link text "Open pipeline", with the accessible name "Open Azure DevOps pipeline for {step title}, {destination label} (opens in a new tab)".
  - Empty state "No pipeline link".
  - History label "Azure DevOps Pipeline URL".
- The row link opens with `target="_blank" rel="noopener noreferrer"`. It never sits in the Status Pill's slot or inside the collapsible instructions.
- After the API change, in `backend/`: `uv run release-manager export-openapi --output ../frontend/src/api/openapi.json`, then in `frontend/`: `npm run gen:api`. CI fails on stale types. If `uv` isn't on PATH, use `backend/.venv/Scripts/release-manager`.
- Tests and docs use placeholder people (`sam.okafor`, `sam@example.com`).

## Review Focus

1. **The component's method changes after a URL is saved** (Azure DevOps → Bamboo). The URL is kept in the database but hidden and not editable, and the row shows nothing. Switching back shows it again. Pinned in Task 3.
2. **A URL with surrounding spaces, or only spaces.** `"  https://dev.azure.com/x  "` is stored trimmed, and `"   "` clears. Pinned in Task 1.
3. **Setting a URL on a template, ad hoc or Bamboo Deploy step through the API** (bypassing the UI) is a `422` on `pipeline_url`, but clearing one is allowed. Pinned in Task 2.
4. **The same URL saved again** (or a title-only edit) writes no `pipeline_url` audit change and doesn't bump the step's `row_version`. Pinned in Task 2.
5. **A reader or Team Lead on release night** sees and can open the link but gets no edit field. Pinned in Task 3.

---

### Task 1: Column, migration and URL rule

**Files:**
- Create: `backend/alembic/versions/0014_step_pipeline_url.py`
- Modify: `backend/src/release_manager/models/runbook.py` (`RunbookStep`)
- Modify: `backend/src/release_manager/domain/runbooks.py`
- Test: `backend/tests/test_runbook_schema.py` (migration/column), `backend/tests/test_runbook_domain.py` (create, named like `test_step_status_domain.py`)

**Interfaces:**
- Produces: `RunbookStep.pipeline_url: Mapped[str]` (default `""`); `normalize_pipeline_url(raw: str) -> str` in `domain/runbooks.py` (returns `""` for blank, else the `normalize_link_url` result; raises `InvalidReleaseText` like it).

- [ ] **Step 1: Write the failing tests**

```python
def test_normalize_pipeline_url_trims_and_clears() -> None:
    assert normalize_pipeline_url("  https://dev.azure.com/org/p/_build/results?buildId=7  ") == (
        "https://dev.azure.com/org/p/_build/results?buildId=7"
    )
    assert normalize_pipeline_url("   ") == ""
    assert normalize_pipeline_url("") == ""
    assert normalize_pipeline_url("http://ado.internal/run/1") == "http://ado.internal/run/1"

@pytest.mark.parametrize("raw", ["ftp://x/y", "dev.azure.com/run", "https://", "https://a b"])
def test_normalize_pipeline_url_rejects(raw: str) -> None:
    with pytest.raises(InvalidReleaseText, match="Enter a link starting with http:// or https://."):
        normalize_pipeline_url(raw)
```

In `test_runbook_schema.py`, add a test that a new `RunbookStep` saved without `pipeline_url` reads back `""`. Follow that file's existing column tests.

- [ ] **Step 2: Run them and confirm they fail**

Run (in `backend/`): `uv run pytest tests/test_runbook_domain.py tests/test_runbook_schema.py -q`
Expected: FAIL: `normalize_pipeline_url` can't be imported and the column is missing.

- [ ] **Step 3: Implement**

- Migration `0014` (`down_revision` = `0013`'s revision id): add `pipeline_url` `sa.Text`, `nullable=False`, `server_default=""`. Downgrade drops it.
- Model: `pipeline_url: Mapped[str] = mapped_column(sa.Text, default="", server_default="")`, placed after `notes_md`.
- `normalize_pipeline_url` as in Interfaces.

- [ ] **Step 4: Run the tests and confirm they pass, plus the migration round-trip**

Run: `uv run pytest tests/test_runbook_domain.py tests/test_runbook_schema.py -q`, then apply it to the dev database: `docker compose exec -T backend release-manager migrate`.
Expected: PASS, and `alembic_version` reads `0014`.

- [ ] **Step 5: Commit**

```bash
git add backend/alembic/versions/0014_step_pipeline_url.py backend/src/release_manager/models/runbook.py backend/src/release_manager/domain/runbooks.py backend/tests/
git commit -m "feat(api): pipeline_url column on runbook steps"
```

### Task 2: Step PATCH sets the URL; output carries it

**Files:**
- Modify: `backend/src/release_manager/api/schemas/runbooks.py` (`UpdateRunbookStepRequest`, `StepComponentOut`, `RunbookStepOut`)
- Modify: `backend/src/release_manager/api/runbooks.py` (`update_step` passes `pipeline_url`)
- Modify: `backend/src/release_manager/services/runbooks.py` (`update_step`, `save_step_text`)
- Modify: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (regenerated)
- Test: `backend/tests/test_release_runbook.py`

**Interfaces:**
- Consumes: `RunbookStep.pipeline_url`, `normalize_pipeline_url` (Task 1).
- Produces (API, for Tasks 3 and 4):
  - `PATCH /api/v1/releases/{version}/runbook/steps/{step_id}` accepts `pipeline_url?: string`.
  - `RunbookStepOut.pipeline_url: string`.
  - `StepComponentOut.deployment_method: "azure_devops_pipeline" | "bamboo" | null`.
  - `save_step_text(..., pipeline_url: str | None = None)`.

- [ ] **Step 1: Write the failing tests** in `test_release_runbook.py`, using the file's helpers (`_admin`, `_make_release`, `_rd`, `_entry`, `_ids`, `_patch`, `_audits`, `_error`, `_runbook`) and `make_component(db, "API", deployment_method="azure_devops_pipeline")`:

```python
def test_deploy_step_pipeline_url_set_change_clear(client, db_session) -> None:
    # Azure DevOps component in EU: set → 200, runbook output carries the URL and
    # component.deployment_method == "azure_devops_pipeline"; audit release.step_updated has
    # changes["pipeline_url"] == {"from": "", "to": URL}; set it again unchanged → 200 and no
    # new audit row and row_version unchanged; "" clears it.

def test_pipeline_url_is_trimmed_and_validated(client, db_session) -> None:
    # "  URL  " stored trimmed; "dev.azure.com/x" → 422, code validation_error,
    # fields[0] == {"field": "pipeline_url", "message": "Enter a link starting with http:// or https://."}
    # explicit null → 422.

def test_pipeline_url_refused_off_azure_devops_deploy_steps(client, db_session) -> None:
    # Bamboo Deploy step, ad hoc step and a template step: non-empty URL → 422 with
    # fields[0] == {"field": "pipeline_url",
    #               "message": "Only Deploy steps for Azure DevOps components take a pipeline URL."}
    # but pipeline_url="" → 200 on each.

def test_pipeline_url_one_per_destination(client, db_session) -> None:
    # Azure DevOps component in AU and EU: setting EU's Deploy step leaves AU's "".
```

Extend the existing `test_contributor_changes_only_own_ad_hoc_steps` and `test_read_only_release_rejects_step_writes` with a `pipeline_url` PATCH on an Azure DevOps Deploy step, expecting `403` and the read-only refusal respectively.

- [ ] **Step 2: Run them and confirm they fail**

Run: `uv run pytest tests/test_release_runbook.py -q -k "pipeline_url or contributor_changes or read_only_release"`
Expected: FAIL: `pipeline_url` is an extra field and gets a `422`.

- [ ] **Step 3: Implement**

- Schema: `PipelineUrl = Annotated[str, _friendly(normalize_pipeline_url, "url_invalid"), Field(max_length=LINK_URL_MAX)]`. Use the `_friendly` from `api/schemas/releases.py`, because it catches `InvalidReleaseText`. Add `pipeline_url: PipelineUrl | None = None` to `UpdateRunbookStepRequest`, and add it to the `_not_null` validator's fields.
- `save_step_text` gains `pipeline_url: str | None = None` and adds `pipeline_url` to `before`/`after`, so the existing diff, no-op skip, version bump and `release.step_updated` audit cover it. The notes PATCH caller passes nothing.
- `update_step` (not `save_step_text`) refuses a non-empty `pipeline_url` unless the step is a component step whose component's `deployment_method == DeploymentMethod.AZURE_DEVOPS_PIPELINE`. It raises `ValidationFailed(message, fields=[{"field": "pipeline_url", "message": message}])` after `_ensure_may_change`, so a contributor still gets `403`. Load the component through `step.release_component_id` the same way `step_rows` does.
- Output: `RunbookStepOut.pipeline_url: str`; `StepComponentOut.deployment_method: DeploymentMethod | None`, filled in `from_row`.
- Regenerate the API types (see Global Constraints).

- [ ] **Step 4: Run and confirm they pass, then run the gates**

Run: `uv run pytest tests/test_release_runbook.py tests/test_audit_coverage.py tests/test_route_auth_gate.py -q`, then `uv run ruff check . && uv run mypy src`.
Expected: PASS. In `frontend/`, `npm run typecheck` passes with the new `schema.ts`.

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/tests frontend/src/api
git commit -m "feat(api): Deploy steps for Azure DevOps components take a pipeline URL"
```

### Task 3: Runbook UI: edit field and row link

**Files:**
- Create: `frontend/src/releases/PipelineLink.tsx`
- Modify: `frontend/src/releases/RunbookStepForm.tsx`
- Modify: `frontend/src/releases/RunbookTab.tsx` (the `titleExtra` at the step row, about line 656)
- Modify: `frontend/src/app/base.css`
- Modify: `frontend/src/admin/audit/describe.ts` (`RELEASE_FIELD_LABELS`)
- Test: `frontend/src/releases/RunbookTab.test.tsx`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `Step.pipeline_url: string`; `Step.component?.deployment_method` (Task 2 schema).
- Produces:
  - `takesPipelineUrl(step: Step): boolean`, exported from `PipelineLink.tsx`. True only for `step.component?.deployment_method === "azure_devops_pipeline"`.
  - `PipelineLink({ step, destinationLabel }: { step: Step; destinationLabel: string })`.

- [ ] **Step 1: Write the failing tests** in `RunbookTab.test.tsx`. Extend the `step(...)` fixture with `pipeline_url: ""` and give `component` a `deployment_method`.

```ts
it("an Azure DevOps Deploy step links to its pipeline in a new tab", ...)
// component { deployment_method: "azure_devops_pipeline" }, pipeline_url set:
// getByRole("link", { name: "Open Azure DevOps pipeline for Deploy API, Australia (AU) (opens in a new tab)" })
//   has href = URL, target "_blank", rel "noopener noreferrer"; visible text "Open pipeline".

it("says when an Azure DevOps Deploy step has no pipeline link yet", ...)
// pipeline_url "" → row contains "No pipeline link"; no such link.

it("shows nothing for Bamboo, ad hoc and template steps", ...)
// Bamboo Deploy step with a stored pipeline_url, an ad hoc step, a template step:
// no "Open pipeline" link and no "No pipeline link" text on any of them.

it("a reader can open the pipeline link but gets no edit field", ...)
// reader session: the link is present; no "Edit" control.

it("edits an Azure DevOps Deploy step's pipeline URL", ...)
// edit mode → Edit on the Deploy step → form has labelled field "Azure DevOps Pipeline URL" with hint
// "Link to this destination's run for this release."; type a URL, Save → PATCH body includes
// { pipeline_url: URL, row_version }; a 422 with field pipeline_url shows its message under the field
// and focuses it.

it("offers no pipeline field when editing other steps", ...)
// Edit on a Bamboo Deploy step and on an ad hoc step: no "Azure DevOps Pipeline URL" field.
```

In `AuditLogPage.test.tsx` (and in the release History tests, if they cover step edits): a `release.step_updated` event with `changes.pipeline_url` reads "Azure DevOps Pipeline URL".

- [ ] **Step 2: Run them and confirm they fail**

Run (in `frontend/`): `npx vitest run src/releases/RunbookTab.test.tsx src/admin/audit`
Expected: FAIL: no link or field.

- [ ] **Step 3: Implement**

- `PipelineLink.tsx` renders nothing unless `takesPipelineUrl(step)`. With a URL, it's an `<a>` in the entry link style, with the visible text "Open pipeline" plus an authored, `aria-hidden`, 12px external-link SVG mark drawn like the Destination Progress marks. Without one, it's `<span className="step-pipeline-missing">No pipeline link</span>` in caption muted.
- `RunbookTab.tsx` makes `titleExtra` render the notes icon (when there are notes) followed by `PipelineLink`. The destination label comes from `destinationLabel(current.destination)`.
- `RunbookStepForm.tsx`, only when editing and `takesPipelineUrl(base)`, renders a `Field` (`type="url"`) after the `StepFields` text and before any later fields. Its draft starts from `base.pipeline_url`. It's included in the PATCH only when changed, and it's registered with `useStepDraft` through `extraDirty` and `extraFields`, so dirty state and first-error focus work as they do for destinations.
- `describe.ts`: `pipeline_url: "Azure DevOps Pipeline URL"` in `RELEASE_FIELD_LABELS`.
- `base.css`: the link gets the entry link rule (`a.entry-name`'s underline and hover). `.step-pipeline-missing` is caption muted. Both sit on the title line with `var(--space-3)` before them.

- [ ] **Step 4: Run and confirm they pass, then the full frontend gates**

Run: `npx vitest run src/releases/RunbookTab.test.tsx src/admin/audit`, then `npm run lint && npm run typecheck && npm test -- --run && npm run build`.
Expected: PASS.

- [ ] **Step 5: Check it in the browser** at the dev stack's `/releases/<version>?tab=runbook`. Use an Azure DevOps component with a URL, one without, and a Bamboo component, in view mode and in edit mode, at a 1280px and a 1024px window. The link and "No pipeline link" sit on the title line without crowding the pill or the stamp.

- [ ] **Step 6: Commit**

```bash
git add frontend/src
git commit -m "feat(web): pipeline URL field and link on Azure DevOps Deploy steps"
```

### Task 4: End to end and design docs

**Files:**
- Modify: `e2e/tests/runbooks.spec.ts`
- Modify: `DESIGN.md` (runbook step row and step form sections)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the e2e test** `"an Admin adds a pipeline URL to one destination's Deploy step"`:
  - Create an Azure DevOps component.
  - Create a release with AU and EU, and add the component.
  - On the Runbook tab, choose EU, turn on edit mode, edit "Deploy …", and fill "Azure DevOps Pipeline URL" with `https://dev.azure.com/example/project/_build/results?buildId=42`. Save.
  - Expect EU's step to show the link with that `href`.
  - Choose AU and expect "No pipeline link".

- [ ] **Step 2: Run it**

Run: the repo's e2e command against `compose.e2e.yaml`, as in `README.md`.
Expected: PASS. Afterwards, check the dev backend is still up and restart it if not.

- [ ] **Step 3: Update `DESIGN.md`**
  - In the runbook step row section: the "Open pipeline ↗" link on the title line (entry link style, new tab, the full accessible name) and the "No pipeline link" state, both only for Azure DevOps Deploy steps.
  - In the step form section: the "Azure DevOps Pipeline URL" field and its hint.

- [ ] **Step 4: Commit**

```bash
git add e2e/tests/runbooks.spec.ts DESIGN.md
git commit -m "test(e2e): pipeline URL on a Deploy step; docs: design system"
```
