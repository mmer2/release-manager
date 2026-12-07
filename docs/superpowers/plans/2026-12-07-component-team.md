# Component Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each catalogue component an optional free-text Team, shown in the Admin components table and on each component in a release's component list.

**Architecture:** One `team` column on `component` (NOT NULL, default `""`). The API normalises the text and reuses an existing spelling that differs only in case. Release views read the team through the existing component join (`EntryComponentOut`); nothing is stored on `release_component`.

**Tech Stack:** FastAPI + Pydantic v2 + SQLAlchemy 2 + Alembic (backend, `uv`); React 19 + TanStack Query + Vitest (frontend); Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-07-component-team-design.md`

## Global Constraints

- `team` is stored as `String(60)`, NOT NULL, default `""`. `""` means no team.
- Normalise: strip, then collapse internal whitespace runs to one space. Max 60 characters after normalising; error message `"Use at most 60 characters."`.
- On create and update, if another component (archived included) has the same team ignoring case, store that component's spelling.
- `UpdateComponentRequest.team`: omit means unchanged, explicit `null` is rejected (same as the other fields), `""` clears.
- Unset team: Admin table shows `Not set` with class `cell-unset`; audit history shows `Not set`; the release meta line leaves it out entirely.
- No new endpoints, no team table, no team on `release_component`, no filtering or grouping by team.
- UI work follows DESIGN.md (the impeccable skill for any visual decision).

## Review Focus

1. Re-casing your own team: a component that is the only one using `payments` is edited to `Payments`. It must save `Payments` (the "existing spelling" lookup must exclude the component being edited). Test in Task 1.
2. Whitespace-only team (`"   "`) normalises to `""` and is treated as clearing, not as a team. Test in Task 1.
3. Two existing spellings already differ (data from before this rule or a race): the lookup must be deterministic, using the spelling of the component that sorts first by `lower(name)`, then `id`. Test in Task 1.
4. Edit form with an untouched team: saving other fields must not send `team`, and clearing a team must send `""` (not omit it). Test in Task 2.
5. Suggestions list: distinct, case-insensitively de-duplicated, sorted, excludes `""`. Test in Task 2.

---

### Task 1: Backend: team column, validation, canonical spelling, API

**Files:**
- Modify: `backend/src/release_manager/domain/catalogue.py` (constants + normaliser)
- Modify: `backend/src/release_manager/models/component.py`
- Create: `backend/alembic/versions/0011_component_team.py`
- Modify: `backend/src/release_manager/api/schemas/catalogue.py`
- Modify: `backend/src/release_manager/api/schemas/releases.py` (`EntryComponentOut`, `ReleaseComponentOut.from_entry`)
- Modify: `backend/src/release_manager/services/components.py`
- Modify: `backend/src/release_manager/api/components.py` (pass `team` through)
- Modify: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (regenerated)
- Test: `backend/tests/test_catalogue_schema.py`, `backend/tests/test_components.py`, `backend/tests/test_release_components.py`

**Interfaces:**
- Produces: `TEAM_MAX = 60`, `TEAM_MESSAGE = "Use at most 60 characters."`, `normalize_team(raw: str) -> str` in `domain/catalogue.py`.
- Produces: `CatalogueTeam` annotated type in `api/schemas/catalogue.py` (`_friendly(normalize_team, "team_invalid")`, `Field(max_length=TEAM_MAX)`).
- Produces: `ComponentOut.team: str`, `EntryComponentOut.team: str`, `CreateComponentRequest.team: CatalogueTeam = ""`, `UpdateComponentRequest.team: CatalogueTeam | None = None`.
- Produces: `services.components.create(..., team: str = "")` and `update(..., team: str | None = None)`; private `_canonical_team(db: Session, team: str, exclude_id: uuid.UUID | None) -> str`.

- [ ] **Step 1: Write failing tests**

In `test_catalogue_schema.py`:
```python
def test_normalize_team() -> None:
    assert normalize_team("  Payments   Core ") == "Payments Core"
    assert normalize_team("   ") == ""
    assert normalize_team("x" * 60) == "x" * 60
    with pytest.raises(InvalidCatalogueText, match="Use at most 60 characters."):
        normalize_team("x" * 61)

def test_component_team_defaults_to_empty(db_session: Session) -> None:
    # A Component added without team has team == "" after flush/refresh.
```

In `test_components.py` (use the file's existing helpers for admin client and creating components):
- `test_create_component_with_team`: POST with `team: " Payments "` → 201, body `team == "Payments"`; audit `changes["team"] == "Payments"`.
- `test_create_component_team_defaults_empty`: POST without `team` → `team == ""`.
- `test_team_reuses_existing_spelling_case_insensitively`: A has `Payments`; create B with `payments` → B `team == "Payments"`.
- `test_team_reuses_archived_component_spelling`: A has `Payments` and is archived; B created with `PAYMENTS` → `"Payments"`.
- `test_recasing_own_team_keeps_new_spelling`: only A has `payments`; PATCH A `team: "Payments"` → `"Payments"`, audit diff `{"team": {"from": "payments", "to": "Payments"}}`.
- `test_team_spelling_is_deterministic_when_variants_exist`: insert directly via db_session A(name "Alpha", team "Payments") and B(name "Beta", team "PAYMENTS"); create C with `payments` → `"Payments"`.
- `test_clear_team_with_empty_string`: PATCH `team: ""` → `""`; PATCH `team: "   "` on a component with a team → `""`.
- `test_team_too_long_422`: 61 characters → 422 with field `team`, message `"Use at most 60 characters."`.
- Add `"team"` to the parametrize list of `test_patch_explicit_null_rejected`.

In `test_release_components.py`:
- `test_entry_component_carries_team`: component with team `Payments` added to a release → the release GET has `components[0]["component"]["team"] == "Payments"`; after PATCHing the component's team to `Billing`, the release GET shows `Billing`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd backend && uv run pytest tests/test_catalogue_schema.py tests/test_components.py tests/test_release_components.py -q`
Expected: FAIL (ImportError on `normalize_team`, missing `team` keys).

- [ ] **Step 3: Implement**

- `normalize_team`: `" ".join(raw.split())`, then the length check.
- Model: `team: Mapped[str] = mapped_column(sa.String(60), default="", server_default="")`.
- Migration `0011` (revises `0010`): `op.add_column("component", sa.Column("team", sa.String(60), nullable=False, server_default=""))`; downgrade drops it.
- Schemas: add the fields listed under Interfaces; add `"team"` to `UpdateComponentRequest._not_null`'s field list; `from_component` and `from_entry` copy `component.team`.
- Service `_canonical_team`: returns `""` for `""`; otherwise selects `Component.team` where `func.lower(Component.team) == team.lower()` and `Component.id != exclude_id` (when given), ordered by `func.lower(Component.name), Component.id`, first row; falls back to `team`.
- `create`: canonicalise and store; include `"team"` in the audit `changes`.
- `update`: canonicalise when `team is not None` (exclude self); include `team` in both dicts passed to `audit.diff`; assign it.
- `api/components.py`: pass `team=body.team` to `create` and `update`.

- [ ] **Step 4: Run backend tests and lint**

Run: `cd backend && uv run pytest -q && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, including `test_audit_coverage.py` (update its component create payload only if the test fails on it).

- [ ] **Step 5: Regenerate API types**

Run: `cd backend && uv run release-manager export-openapi --output ../frontend/src/api/openapi.json && cd ../frontend && npm run gen:api && npm run typecheck`
Expected: `schema.ts` gains `team` on the four schemas; typecheck passes (or fails only in frontend test fixtures missing `team`; add `team: ""` to those fixtures).

- [ ] **Step 6: Commit**

```bash
git add backend frontend/src/api
git commit -m "feat(api): an optional team on each component"
```

---

### Task 2: Admin components: Team field, suggestions, column, audit label

**Files:**
- Modify: `frontend/src/admin/components/ComponentForm.tsx`
- Modify: `frontend/src/admin/components/ComponentsPage.tsx`
- Modify: `frontend/src/admin/audit/describe.ts`
- Test: `frontend/src/admin/components/ComponentsPage.test.tsx`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `CatalogueComponent.team: string`, `CreateComponentInput.team?: string`, `UpdateComponentInput.team?: string | null` from Task 1.
- Produces: `teamNames(components: CatalogueComponent[]): string[]` exported from `ComponentsPage.tsx` (or a small sibling module), and a new `ComponentForm` prop `teams: string[]`.

- [ ] **Step 1: Write failing tests** (in `ComponentsPage.test.tsx`, following the file's existing mock-fetch pattern)

- `"shows each component's team, and Not set when it has none"`: rows with `team: "Payments"` and `team: ""`; the Team column header exists; the first row's Team cell reads `Payments`; the second reads `Not set` and has class `cell-unset`.
- `"sends the team when adding"`: fill Name, choose a method, type ` Payments ` in Team, Save → the POST body has `team: "Payments"`.
- `"suggests existing team names"`: components with teams `Payments`, `payments`, `Billing`, `""` → the Team input's `list` attribute points at a `<datalist>` whose option values are exactly `["Billing", "Payments"]`.
- `"edit leaves an untouched team out and sends a cleared one"`: edit a row with team `Payments`, change only the description, Save → the PATCH body has no `team` key; then edit again, clear Team, Save → the PATCH body has `team: ""`.

In `AuditLogPage.test.tsx`: `"shows a cleared team as Not set"`: a component update event with `changes: { team: { from: "Payments", to: "" } }` renders `Payments` → `Not set`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd frontend && npx vitest run src/admin`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `teamNames`: drop `""`, keep the first spelling seen per lower-cased name, sort with `localeCompare`.
- `ComponentForm`: `team` state from `component?.team ?? ""`; a `Field` labelled `Team`, `name="team"`, `autoComplete="off"`, `list={datalistId}` placed after Deployment method, with error from `fieldMessage("team")`; the datalist (id from `useId`) renders `teams`. Include `team.trim() !== component.team` in `dirty`. Create sends `team: team.trim()`. Update sends `team` only when `team.trim() !== component.team`.
- `ComponentsPage`: a `Team` `<th>` after Deployment method; the cell mirrors the deployment-method cell (`cell-unset` + `Not set` when empty); pass `teams={teamNames(components)}` to both `ComponentForm` usages. Update any `colSpan` on the inline editor row to the new column count.
- `describe.ts`: the unset branch returns `"Not set"` for `deployment_method` and `team`.

- [ ] **Step 4: Run frontend checks**

Run: `cd frontend && npx vitest run && npm run lint && npm run typecheck`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/admin
git commit -m "feat(web): set and show a component's team in the catalogue"
```

---

### Task 3: Release component list shows the team; e2e

**Files:**
- Modify: `frontend/src/releases/ReleaseComponents.tsx` (the `entry-meta` paragraph, ~line 117)
- Test: `frontend/src/releases/ReleasePage.test.tsx`
- Modify: `e2e/tests/catalogues.spec.ts`, `e2e/tests/releases.spec.ts`
- Modify: `DESIGN.md` only if it documents the entry meta line's parts

**Interfaces:**
- Consumes: `entry.component.team: string` from Task 1.

- [ ] **Step 1: Write failing tests** (in `ReleasePage.test.tsx`, beside the existing `/Added by Cara Contributor · /` assertion)

- `"leads a component's meta line with its team"`: an entry whose component has `team: "Payments"` → its `.entry-meta` text starts with `Payments · Added by `.
- `"leaves the team out when the component has none"`: `team: ""` → the `.entry-meta` text starts with `Added by `.

- [ ] **Step 2: Run them to see them fail**

Run: `cd frontend && npx vitest run src/releases/ReleasePage.test.tsx`
Expected: the first new test FAILS.

- [ ] **Step 3: Implement**

In the `entry-meta` paragraph, render `{entry.component.team && <>{entry.component.team}{" · "}</>}` before `"Added by "`.

- [ ] **Step 4: Extend e2e**

- `catalogues.spec.ts`: when adding API V1 (step 2), also fill `Team` with `Payments`; assert the row contains `Payments`.
- `releases.spec.ts`: where a component is added to a release, first give that component a team (through the admin UI or the spec's existing API setup helper, whichever the spec already uses), then assert the release's component row meta contains `Payments · Added by`.

Run: `bash scripts/e2e.sh`
Expected: all e2e tests pass. Afterwards check the dev backend is still up (see memory note on stale dev backend) and restart it if not.

- [ ] **Step 5: Full verification and commit**

Run: `cd frontend && npx vitest run && npm run lint && npm run typecheck && npx prettier --check src`
Expected: all pass.

```bash
git add frontend/src/releases e2e/tests DESIGN.md
git commit -m "feat(web): show the owning team on a release's components"
```
