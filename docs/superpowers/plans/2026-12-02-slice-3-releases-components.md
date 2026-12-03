# Release Manager — Slice 3: Releases and Components Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Release Admins create, edit, cancel and list releases, and Admins reopen them. A release has a version, a git branch, a Markdown summary and links. Contributors and above add components to a release. Everyone who can view a release sees its overview, components and History, and every change is audited.

**Architecture:** This follows the Slice 1 and 2 patterns:
- `domain/releases.py` holds the rules and messages;
- three models (`release`, `release_link`, `release_component`) and migration `0007`;
- `services/releases.py` and `services/release_components.py`, which flush and audit (with `release_id`) but never commit;
- `api/releases.py`, whose handlers commit, and `api/schemas/releases.py` (Pydantic, `extra="forbid"`);
- the audit-coverage and route-auth gates;
- frontend pages under `frontend/src/releases/`.

There are no new dependencies. `<Markdown>` (Slice 2) renders the summary.

**Tech Stack:** As before (FastAPI, SQLAlchemy 2.0 sync, Alembic, Postgres 16, React 19 + TS + Vite, TanStack Query, Vitest + MSW, Playwright).

**Spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md`: §2 (permissions), §3 Release, ReleaseLink, ReleaseComponent and the Release state machine, §4 screens 2–3. Slice 3 of 6.

**User decisions, 2026-12-02 (these override the spec):**
- A component entry is **just the component**, plus who added it and when. It has no team, config/data-layer flags, Jira refs or notes "for the moment". A component therefore appears **at most once** per release, which replaces the spec's "duplicates allowed but flagged".
- **Cancel and reopen** are in this slice. Completing a release comes with the runbook (Slice 5).
- The release **History tab is visible to everyone who can view the release** (Permission.VIEW). The global audit log stays Admin-only.
- Destinations, runbook generation and the "Deploy <component>" steps (all destinations by default, or limited to some) are **Slice 4**, not here.
- Standing rules: no position or sequence numbers in the UI (DESIGN.md Don't), and all UI work goes through `impeccable`.

## Global Constraints

- **Branch and PR:** branch `feature/slice-3-releases` off `main`, worked in place. Open a PR; `main` requires the `backend`, `frontend`, `api-types` and `e2e` checks to pass. Before pushing more commits to an existing PR, check it is still OPEN as a separate step. Debug or diagnostic commits never go on a PR branch; use a throwaway draft PR.
- **Commits:** `type(scope): summary`, no trailers.
- **Permissions** (they already exist in `domain/roles.py`; don't add new ones):
  - reads: `VIEW`;
  - create, edit, cancel a release, and add/remove links: `MANAGE_RELEASES` (Admin, Release Admin);
  - reopen: `REOPEN_RELEASES` (Admin);
  - add a component, and remove an entry you added yourself: `ADD_RELEASE_COMPONENTS` (Admin, Release Admin, Contributor);
  - remove anyone's entry: `EDIT_ANY_RELEASE_COMPONENT` (Admin, Release Admin).
  - If a user removes someone else's entry without `EDIT_ANY_RELEASE_COMPONENT`, they get 403 `forbidden`, `"You can only remove components you added."`
- **Release fields:**
  - `version`: trimmed, 1–32 characters, matching `^[A-Za-z0-9._-]+$`; message `"Use 1–32 letters, numbers, dots, dashes or underscores."`
    - It is unique case-sensitively, as stored. A clash gives 409 `version_taken`, `"Release <version> already exists."` A cancelled release keeps its version reserved.
    - It is **immutable** after create, and it is the release's key in URLs and the API (`/api/v1/releases/{version}`, `/releases/{version}`).
  - `git_branch`: trimmed, 0–200 characters, with no whitespace inside; message `"Use up to 200 characters with no spaces."` Empty is allowed.
  - `summary_md`: 0–20,000 characters, not trimmed; message `"Use at most 20,000 characters."`
- **Status:** a stored column with values `planning` | `in_progress` | `completed` | `cancelled`. A new release is `planning`.
  - **Cancel** (`POST /releases/{version}/cancel` `{row_version, reason}`): the reason is required, 1–500 characters after trimming (`"Give a reason (up to 500 characters)."`). Cancel is allowed from `planning` or `in_progress`. From `completed` or `cancelled` it gives 409 `invalid_transition`, `"Only a release that isn't completed or cancelled can be cancelled."`
  - **Reopen** (`POST /releases/{version}/reopen` `{row_version, reason}`): it has the same reason rule and is allowed only from `cancelled` or `completed`. It sets `planning`, because no runbook steps exist yet in this slice. Leave a `# Slice 5: in_progress if any step has started` comment at the decision point. Otherwise it gives 409 `invalid_transition`, `"Only a completed or cancelled release can be reopened."`
  - A **read-only release** (`completed` or `cancelled`) rejects every write except reopen with 409 `release_read_only`, `"This release is <status>, so it can't be changed."` That covers update, links and components.
- **Links:** `label` 1–100 characters after trimming. `url` 1–2,000 characters, and it must parse as `http` or `https` with a host; otherwise `"Enter a link starting with http:// or https://."` A release has at most 20 links (422 `too_many_links`, `"A release can have at most 20 links."`). Links are kept in the order they were added; there's no reordering and nothing on screen is numbered. Routes:
  - `POST /releases/{version}/links` `{label, url}` returns 201;
  - `PATCH /releases/{version}/links/{link_id}` `{label?, url?}`;
  - `DELETE /releases/{version}/links/{link_id}` returns 204.
  - Link writes bump the release's `row_version` and are audited.
- **Components:**
  - `POST /releases/{version}/components` `{component_id}` returns 201. The component must exist and be active, otherwise 422 on `component_id`, `"Choose an active component."` If it's already in the release: 409 `component_already_added`, `"<name> is already in this release."` (backed by the unique constraint `uq_release_component_release_component`).
  - `DELETE /releases/{version}/components/{entry_id}` returns 204.
  - An entry is `{id, component: {id, name, deployment_method, is_active}, added_by: {id, display_name}, added_at}`, and entries are listed by `lower(component.name)`.
- **Optimistic concurrency:**
  - `row_version` on the release; PATCH, cancel and reopen send it. A stale value gives 409 `stale_row_version`, `"This release was changed by someone else. Reload and try again."`
  - A no-op PATCH gets 200 with no audit and no bump. An explicit `null` gets 422.
  - Component and link writes don't take a `row_version`: they're additive, keyed by id, with uniqueness enforced.
- **Concurrency:** writes that check a release's status (everything except create) lock the release row `FOR UPDATE` first. A component add and a cancel can't interleave.
- **List:** `GET /api/v1/releases` returns `[{version, status, git_branch, component_count, created_at, updated_at}]`, newest first by `created_at`. An optional `status` query filter takes one of the four values. There's no pagination yet; add `# paginate when >200` as a comment.
- **Detail:** `GET /api/v1/releases/{version}` returns `{version, status, git_branch, summary_md, links:[{id,label,url}], components:[…], status_reason, created_at, created_by:{id,display_name}, updated_at, row_version}`. An unknown version gives 404, `"Release not found."` `status_reason` is the last cancel or reopen reason, or null.
- **History:** `GET /api/v1/releases/{version}/history` (VIEW) returns this release's audit events, newest first, in the same shape and pagination (`cursor`) as `/api/v1/audit-events`, filtered by `release_id`. Reuse the audit API's query and serialiser; don't copy them.
- **Audit actions** (exact; every one sets `release_id`):
  - `release.created` with `{version, git_branch}`;
  - `release.updated` with a diff over git_branch and summary_md;
  - `release.cancelled` with `{reason}`;
  - `release.reopened` with `{reason, status: {from, to}}`;
  - `release.link_added` with `{label, url}`;
  - `release.link_updated` with a diff;
  - `release.link_removed` with `{label}`;
  - `release.component_added` with `{component: <name>}`;
  - `release.component_removed` with `{component: <name>}`.
  - `entity_type` is `"release"`, with `entity_id = str(release.id)`, for all of them.
- **UI:**
  - all UI work goes through `impeccable`: run `context --target` and read `reference/craft-floor.md` before editing;
  - follow DESIGN.md: no numbers, status as words, not pills; Noto Serif for page titles only; one violet button per panel;
  - Markdown goes through `<Markdown>`;
  - verify with screenshots at 1440×900 and 1024×768 against http://localhost:5173, staging writes with route interception when the user's data could be touched.

## Review Focus

1. **A cancelled release taking writes.** Every write route (update, links, components, cancel twice) gives 409 `release_read_only` or `invalid_transition` once the release is cancelled, and reopen works. Test: Task 2 `test_cancelled_release_is_read_only`, which checks every route.
2. **Contributor removal rights.** A Contributor can remove their own entry and gets 403 on someone else's. A Release Admin can remove anyone's. Test: Task 3 `test_contributor_removes_only_own_entries`.
3. **Adding a component during a cancel.** The row lock makes them serialise: whichever runs second either sees `cancelled` (409) or the cancel sees the new entry. There are never partial states. Test: Task 3 `test_component_add_and_cancel_serialise`, two sessions in the style of Slice 2's `test_concurrent_writers_serialise`.
4. **Hostile link URLs.** `javascript:alert(1)`, `data:…`, `//evil.com` and ` http://x` with a leading space (trimmed, then accepted) are handled, and the UI renders links with `rel="noopener noreferrer"`. Tests: Task 2 `test_link_url_rules` and Task 6 `renders links safely`.
5. **Version in URLs.** `2523`, `v2.5.1-hotfix` and `R_1` work as paths, while `../x`, `a b` and a 33-character version are rejected at create. The detail route for an unknown version shows a not-found state, not a crash. Tests: Task 2 `test_version_rules` and Task 6 `shows not found for an unknown release`.

---

## File structure

```
backend/
  alembic/versions/0007_releases.py
  src/release_manager/
    domain/releases.py               # limits, messages, ReleaseStatus, transitions
    domain/audit_actions.py          # + RELEASE_* actions
    models/release.py  models/__init__.py   # Release, ReleaseLink, ReleaseComponent
    services/releases.py             # create/update/cancel/reopen/links, read-only guard, lock
    services/release_components.py   # add/remove with ownership
    api/releases.py  api/schemas/releases.py
    api/audit.py                     # extract a reusable query for history; entity_label for release (version)
    app.py
  tests/test_release_schema.py  tests/test_releases.py  tests/test_release_components.py
  tests/test_release_history.py  tests/test_audit_coverage.py (cases)
frontend/src/
  releases/{api.ts,ReleasesPage.tsx,CreateReleaseForm.tsx,ReleasePage.tsx,ReleaseOverview.tsx,
            ReleaseComponents.tsx,ReleaseHistory.tsx,ReleaseLinks.tsx,*.test.tsx}
  admin/audit/describe.ts  admin/audit/AuditLogPage.tsx (filter "Release changes")
  app/nav.ts  app/App.tsx
e2e/tests/releases.spec.ts
```

---

### Task 1: Release schema and rules

**Files:**
- Create: `domain/releases.py`, `models/release.py`, `alembic/versions/0007_releases.py`
- Modify: `models/__init__.py`
- Test: `tests/test_release_schema.py`

**Interfaces:**
- `domain.releases`:
  - `VERSION_MAX = 32`, `VERSION_PATTERN = r"^[A-Za-z0-9._-]+$"`, `BRANCH_MAX = 200`, `SUMMARY_MAX = 20_000`, `REASON_MAX = 500`, `LINK_LABEL_MAX = 100`, `LINK_URL_MAX = 2_000`, `MAX_LINKS = 20`, and the messages from Global Constraints;
  - `class InvalidReleaseText(ValueError)` with a `field` attribute;
  - `normalize_version`, `normalize_branch`, `check_summary`, `normalize_reason`, `normalize_link_label`, `normalize_link_url`. The URL check uses `urllib.parse`: the scheme is in `{"http","https"}`, the netloc is non-empty, and there's no whitespace after the trim.
  - `class ReleaseStatus(StrEnum)`: PLANNING, IN_PROGRESS, COMPLETED, CANCELLED;
  - `READ_ONLY = frozenset({COMPLETED, CANCELLED})`;
  - `can_cancel(status) -> bool`, `can_reopen(status) -> bool`.
- **`release`:**
  - columns: `id` UUID pk; `version` str(32), unique (`uq_release_version`); `status` str(32) with check `ck_release_status`; `git_branch` str(200) default ""; `summary_md` Text default ""; `status_reason` str(500) nullable; `created_by` FK user (restrict); `created_at`, `updated_at`, `row_version`;
  - index `ix_release_created_at`.
- **`release_link`:** `id`; `release_id` FK cascade delete; `label` str(100); `url` str(2000); `created_at`; index `ix_release_link_release_id_created_at`.
- **`release_component`:** `id`; `release_id` FK cascade delete; `component_id` FK component (restrict); `added_by` FK user (restrict); `added_at`; unique `uq_release_component_release_component` on `(release_id, component_id)`.
- Migration `0007` has `down_revision="0006"`; its downgrade drops all three tables.

- [ ] **Step 1: Write the failing tests:**
  - `test_version_rules`: `2523`, `v2.5.1-hotfix` and `R_1` pass. `../x`, `a b`, `""` and 33 characters raise the exact message.
  - `test_link_url_rules`:
    - `https://x.y/p` passes;
    - ` http://x.y ` is trimmed;
    - `javascript:alert(1)`, `data:text/html,x`, `//evil.com`, `ftp://x` and `http://` (no host) raise the URL message.
  - `test_branch_and_reason_rules`.
  - `test_transitions`: can_cancel and can_reopen for each status.
  - `test_status_check_constraint`.
  - `test_unique_component_per_release`.
  - `test_cascade_deletes_links_and_entries`.
  - `test_orm_metadata_matches_migrations` stays green.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backend suite, ruff, mypy and `alembic check`, plus an upgrade, downgrade, upgrade on the dev DB. Expected: pass.
- [ ] **Step 5: Commit** `feat(releases): release schema and rules`

### Task 2: Releases API (create, read, update, cancel, reopen, links)

**Files:**
- Create: `services/releases.py`, `api/releases.py`, `api/schemas/releases.py`
- Modify: `domain/audit_actions.py`, `app.py`, `tests/test_audit_coverage.py`
- Test: `tests/test_releases.py`

**Interfaces:**
- **Schemas** (pattern from `api/schemas/catalogue.py`: `_friendly` BeforeValidator, `_not_null`):
  - `CreateReleaseRequest {version, git_branch="", summary_md=""}`
  - `UpdateReleaseRequest {row_version, git_branch?, summary_md?}`
  - `TransitionRequest {row_version, reason}`
  - `CreateLinkRequest {label, url}`, `UpdateLinkRequest {label?, url?}`
  - `ReleaseSummaryOut`, `ReleaseOut`, `LinkOut`, `ReleaseComponentOut`, shaped as in Global Constraints.
- **Routes** (prefix `/api/v1/releases`):
  - `GET ""` (optional `status`) and `GET /{version}`;
  - `POST ""` returns 201;
  - `PATCH /{version}`;
  - `POST /{version}/cancel` and `POST /{version}/reopen`;
  - `POST /{version}/links` returns 201;
  - `PATCH /{version}/links/{link_id}`;
  - `DELETE /{version}/links/{link_id}` returns 204.
  - Each route has the permission from Global Constraints. An unknown version or link gives 404.
- **Service:**
  - `_lock_release(db, version) -> Release` does `FOR UPDATE` plus `populate_existing`, and gives 404 if missing.
  - `_ensure_writable(release)` raises `release_read_only`.
  - Every write: lock, check writable (except reopen), check `row_version` where sent, mutate, then bump `row_version` and `updated_at`, flush, and audit with `release_id`.
  - A create that hits the unique version races inside a savepoint and maps to `version_taken` by constraint name (see `services/users.py` `_unique_violation`).
- **Gates:** audit-coverage gets cases for every mutating route here. The route-auth gate passes. A role matrix test checks: Reader gets 403 on all writes; Contributor gets 403 on release, link and transition writes; Release Admin gets 403 on reopen; Admin succeeds on everything.

- [ ] **Step 1: Write the failing tests:**
  - `test_create_list_and_get`;
  - `test_create_duplicate_version_409`, including a cancelled release keeping its version;
  - `test_update_audits_diff_and_bumps_version`;
  - `test_noop_update_writes_nothing`;
  - `test_stale_row_version_409` (update, cancel, reopen);
  - `test_cancel_requires_reason_and_sets_status_reason`;
  - `test_cancelled_release_is_read_only` (every write route gives `release_read_only`; a second cancel gives `invalid_transition`);
  - `test_reopen_admin_only_sets_planning`;
  - `test_reopen_from_planning_409`;
  - `test_links_add_update_remove_and_order`;
  - `test_link_url_rules` (through the API);
  - `test_max_20_links`;
  - `test_list_status_filter`;
  - `test_release_role_matrix`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates, plus ruff and mypy. Regenerate the API types:
  `cd backend && uv run release-manager export-openapi --output ../frontend/src/api/openapi.json && cd ../frontend && npm run gen:api`
- [ ] **Step 5: Commit** `feat(releases): releases API`

### Task 3: Release components API

**Files:**
- Create: `services/release_components.py`
- Modify: `api/releases.py`, `api/schemas/releases.py`, `tests/test_audit_coverage.py`
- Test: `tests/test_release_components.py`

**Interfaces:**
- `add(db, actor, version, component_id) -> ReleaseComponent`:
  - locks the release and checks it's writable;
  - the component must be active;
  - a savepoint around the insert maps the unique violation to `component_already_added`;
  - audits `release.component_added`.
- `remove(db, actor, version, entry_id) -> None`:
  - locks and checks writable;
  - the entry must belong to this release (else 404 `"Component entry not found."`);
  - if `entry.added_by != actor.id` and the actor lacks `EDIT_ANY_RELEASE_COMPONENT`, gives 403 with the exact message;
  - audits `release.component_removed`.
- Both bump the release's `updated_at`, but not its `row_version`: component writes aren't covered by the release's optimistic version.

- [ ] **Step 1: Write the failing tests:**
  - `test_add_lists_entry_with_component_and_adder`;
  - `test_add_archived_or_unknown_component_422`;
  - `test_add_twice_409`;
  - `test_contributor_removes_only_own_entries`;
  - `test_release_admin_removes_any`;
  - `test_reader_cannot_add`;
  - `test_cancelled_release_rejects_component_writes`;
  - `test_component_add_and_cancel_serialise` (two sessions; see Review Focus 3);
  - `test_entries_sorted_by_component_name`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite and gates. Regenerate the API types.
- [ ] **Step 5: Commit** `feat(releases): release components API`

### Task 4: Release history and audit sentences

**Files:**
- Modify: `api/audit.py` (extract the event query and serialiser into a function used by both routes; add `entity_label` = release `version` for `entity_type == "release"`), `api/releases.py` (`GET /{version}/history`), `frontend/src/admin/audit/describe.ts`, `frontend/src/admin/audit/AuditLogPage.tsx` (option `{ value: "release.", label: "Release changes" }`)
- Test: `tests/test_release_history.py`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Sentences** (exact; `<v>` is the version from `entity_label`, falling back to `changes.version`):
- `release.created`: `Release <v> created`
- `release.updated`: `Release <v> updated`, with change lines (`summary_md` shows as `summary changed`, like the template's Markdown note lines)
- `release.cancelled`: `Release <v> cancelled: <reason>`
- `release.reopened`: `Release <v> reopened: <reason>`
- `release.link_added`: `Link "<label>" added to release <v>`; `release.link_updated`: `Link "<label>" updated on release <v>`, using the new label when renamed, with change lines; `release.link_removed`: `Link "<label>" removed from release <v>`
- `release.component_added`: `<component> added to release <v>`; `release.component_removed`: `<component> removed from release <v>`

- [ ] **Step 1: Write the failing tests:**
  - `test_history_lists_only_this_release_newest_first`;
  - `test_history_visible_to_reader`;
  - `test_history_unknown_version_404`;
  - `test_history_paginates`;
  - frontend `describes release actions`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the backend and frontend suites. Regenerate the API types.
- [ ] **Step 5: Commit** `feat(releases): release history and readable events`

### Task 5: Releases list and create (Impeccable)

**Files:**
- Create: `frontend/src/releases/api.ts`, `ReleasesPage.tsx`, `CreateReleaseForm.tsx`, `ReleasesPage.test.tsx`
- Modify: `app/nav.ts` (put `{ to: "/releases", label: "Releases", description: "Every release, what it ships and where it stands." }` **first**, with no permission), `app/App.tsx`

**Behaviour:**
- **Page head:** title **Releases** with the lede "Every release, newest first." It has one violet **Create release** button, shown only with `manage_releases`.
- **Search** by version, following the Users-page pattern: a `type="search"` field labelled "Search releases", Escape clears it, and the empty state offers "Clear search".
- **Table:** Version (the row header, linking to `/releases/<version>`), Status (the word: Planning, In progress, Completed or Cancelled; never a pill), Branch (muted; empty shows nothing), Components (written as `3 components` / `1 component` / `No components`), and Created (date). Cancelled rows are desaturated in place.
- **Create form:** an inline panel with **Version** (hint "Letters, numbers, dots, dashes or underscores. It can't be changed later."), **Git branch** (optional), and **Summary** using Slice 2's Write/Preview tabs (reuse that component; extract it to `app/` if it's private to the template page). On success, go to `/releases/<version>`. `version_taken` shows on the Version field.
- **Empty state:** `No releases yet.`, plus the hint `Create the first release to start tracking what it ships.` (for `manage_releases`) or `Releases appear here once a Release Admin creates one.` (for everyone else).

- [ ] **Step 1: Write the failing MSW tests:**
  - `lists releases newest first with status as words`;
  - `component counts read naturally`;
  - `searches by version`;
  - `creates a release and opens it`;
  - `shows version_taken on the Version field`;
  - `Create release only with manage_releases`;
  - `Releases is the first nav item for everyone`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable.
- [ ] **Step 4: Verify:**
  - lint, typecheck, prettier, tests and build;
  - screenshots at 1440 and 1024 into `.impeccable/review/slice3-releases/`: the list with realistic releases (2523 planning, 2522 cancelled, 2521 planning), the create panel, the empty state and a search with no match.
- [ ] **Step 5: Commit** `feat(web): releases list and create`

### Task 6: Release page (Impeccable)

**Files:**
- Create: `frontend/src/releases/ReleasePage.tsx`, `ReleaseOverview.tsx`, `ReleaseLinks.tsx`, `ReleaseComponents.tsx`, `ReleaseHistory.tsx`, `ReleasePage.test.tsx`
- Modify: `app/App.tsx` (route `/releases/:version`)

**Behaviour:**
- **Page head:** the Noto Serif title `Release <version>`, then the status word and branch on a muted line beneath. While cancelled, a quiet notice reads `Cancelled: <status_reason>`.
- **Tabs:** **Overview** and **History**. Use a real tablist, like the Write/Preview tabs. History is visible to everyone.
- **Overview:**
  - **Summary:** rendered with `<Markdown>`. When empty: `No summary yet.`
  - **Links:** a list of label links (`target="_blank" rel="noopener noreferrer"`), with **Add link** (an inline label + URL form), and Edit and Remove per link (Remove confirms in a strip, as on the template page). Shown with `manage_releases` while writable.
  - **Edit release:** an inline panel with Git branch and Summary (Write/Preview), using a stale `row_version` Reload alert like the other pages.
  - **Components:** a list of component names, each with a muted meta line `Added by <name> · <date>`; an archived component reads `<name> (archived)`.
    - **Add component:** a select of the active components not already in the release, plus **Add**. When none are left, it shows `Every active component is already in this release.`
    - **Remove** shows on entries the user may remove (their own, or any with `edit_any_release_component`), with confirm-strip behaviour.
    - Empty: `No components yet.`
  - **Danger group** (`manage_releases`, writable): **Cancel release** opens an inline panel with a required **Reason** field, a danger **Cancel release** button and **Keep release**.
  - **Reopen** (`reopen_releases`, when cancelled or completed): an inline panel with a required Reason and **Reopen release**.
  - Read-only releases hide every edit, add and remove control.
- **History:** sentence-led rows using the audit-log entry pattern and `describe.ts` (newest first, Load more, no numbers).
- **Unknown version:** title `Release not found`, plus a link back to Releases.
- **Notices** (always-present `role="status"`): `Release saved.`, `Link added.`, `Link saved.`, `Link removed.`, `<component> added.`, `<component> removed.`, `Release cancelled.`, `Release reopened.`

- [ ] **Step 1: Write the failing MSW tests:**
  - `shows overview with rendered summary and links`;
  - `renders links safely`;
  - `edits branch and summary`;
  - `shows Reload on a stale save`;
  - `adds and removes a link`;
  - `adds a component from the active ones not yet in the release`;
  - `contributor sees Remove only on their own entries`;
  - `cancels with a required reason and becomes read-only`;
  - `admin reopens a cancelled release`;
  - `reader sees no edit controls`;
  - `history tab lists this release's events`;
  - `shows not found for an unknown release`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** through Impeccable.
- [ ] **Step 4: Verify:**
  - lint, typecheck, prettier, tests and build;
  - screenshots at 1440 and 1024: the overview (planning, with links and 4 components), editing, adding a component, the cancel panel, the cancelled read-only state, the History tab, and not found.
  - Stage writes with route interception where the user's data could be touched.
- [ ] **Step 5: Commit** `feat(web): release page`

### Task 7: E2E and design check

**Files:** Create `e2e/tests/releases.spec.ts`.

- [ ] **Step 1: Write the spec:**
  1. The Admin creates components "Email Service" and "Report Mailer", and a Contributor user with an email.
  2. The Admin creates release `2523` with a branch and a summary, and adds the link "Core PR" → `https://github.com/example/core/pull/1`.
  3. The Contributor signs in, opens 2523, adds "Email Service", and sees Remove only on that entry after the Admin adds "Report Mailer".
  4. The Admin cancels with the reason "Moved to next sprint". The page becomes read-only and the Contributor's add control is gone.
  5. The Admin reopens with the reason "Back in scope", and the status reads Planning.
  6. The History tab shows `Release 2523 cancelled: Moved to next sprint` and `Email Service added to release 2523`.
- [ ] **Step 2: Run** `./scripts/e2e.sh`. Expected: `4 passed`. Then check `/readyz`.
- [ ] **Step 3: Impeccable finish review**, run by the controller. Apply the fixes in one batch, then run the documenter if the system changed.
- [ ] **Step 4: Commit** `test(e2e): releases flow`, then open the PR.

---

## Done when
- The PR is green on the 4 required checks.
- At http://localhost:5173 a Release Admin can create, edit, cancel a release and add links. An Admin can reopen it. A Contributor can add components and remove their own.
- Everyone can read a release and its History.
- No position numbers appear anywhere.
- The finish review says `ship`.
