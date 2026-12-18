# Release PRs (Part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A release lists its GitHub pull requests in a "PRs" section in place of Links, and the Git branch field is gone everywhere.

**Architecture:** A new `release_pull_request` table, filled at migration time from existing links that are GitHub PR URLs; `release_link` stays in the database, unused. The same migration drops `release.git_branch`. PR routes mirror the link routes they replace (same permission, release lock, release `row_version` bump, one audit event, read-only refusal). The frontend's `ReleaseLinks` becomes `ReleasePullRequests`, with one URL field and the GitHub mark on each row.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, pydantic; React + TypeScript, TanStack Query, Vitest + Testing Library + MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-release-prs-and-merge-check-design.md` (Part 1 only; Part 2, the merge check, gets its own plan).

**Branch:** `feature/release-prs` (plain feature branch, no worktree).

## Global Constraints

- Accepted URL: `https://github.com/{owner}/{repo}/pull/{number}`; also `http`, a `www.` host, any host case, a trailing slash, or a trailing path, query or fragment (`/files`, `/commits`, `?x`, `#issuecomment-1`), all dropped. Owner and repo: letters, digits, `-`, `_`, `.`, 1–100 characters each, and the repo is not `.` or `..`. Number: 1 to 2,147,483,647, no leading zero. Trimmed; no inner whitespace; at most 2,000 characters.
- Stored URL is canonical: `https://github.com/{owner}/{repo}/pull/{number}`, owner and repo in the case given.
- Invalid URL: 422, field `url`, message "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>.", pydantic error type `url_invalid`.
- Duplicate (same owner, repo case-insensitively, and number, on the same release): 422, code `pull_request_duplicate`, field `url`, message "This PR is already on the release."
- At most 20 per release: 422, code `too_many_pull_requests`, message "A release can have at most 20 PRs."
- Routes: `POST /api/v1/releases/{version}/pull-requests` `{url}` → 201; `PATCH …/pull-requests/{id}` `{url}` → 200; `DELETE …/pull-requests/{id}` → 204. Permission `MANAGE_RELEASES` (the `Manager` dependency links use). No `row_version` in the requests; every write locks the release (`lock_release`) and bumps its `row_version` and `updated_at` (`_touch(..., bump_version=True)`), as links do. A no-op PATCH writes no audit event and doesn't bump.
- Audit actions and payloads, where `ref` is `"{owner}/{repo}#{number}"`:
  - `release.pull_request_added`: `{"pull_request": ref, "url": url}`
  - `release.pull_request_updated`: `{"pull_request": {"from": old_ref, "to": new_ref}}`
  - `release.pull_request_removed`: `{"pull_request": ref}`
- Out shape: `PullRequestOut {id, owner, repo, number, url}`; `ReleaseOut.pull_requests` in creation order (`created_at`, then `id`). `links` and `git_branch` leave `ReleaseOut`, `ReleaseSummaryOut`, `CreateReleaseRequest` and `UpdateReleaseRequest`.
- Old audit events keep reading: `release.link_*` sentences and the "Git branch" field label stay in `describe.ts`.
- UI copy: section "PRs"; empty "No PRs yet."; Edit button name "Edit PRs"; foot button "Add PR"; field "Pull request link" with hint "Paste the PR from GitHub, like github.com/litmoscorp/Litmos_Core/pull/11057."; submit "Add PR" / "Save"; row name "{repo} #{number}", meta line "{owner}"; row actions "Edit {repo} #{number}" / "Remove {repo} #{number}"; remove question `Remove "{repo} #{number}" from this release?`; notices "PR added.", "PR saved.", "PR removed.".
- GitHub mark: Octicons `mark-github` path (16×16 viewBox, MIT), 16px, muted, `aria-hidden`, before the row name.
- After each API change, in `backend/`: `.venv/Scripts/release-manager export-openapi --output ../frontend/src/api/openapi.json`, then in `frontend/`: `npm run gen:api`.
- Backend tests: `cd backend && .venv/Scripts/pytest -W error -q`. Frontend: `cd frontend && npm test -- --run`, `npm run lint`, `npm run typecheck`, `npx prettier --check src`. Run `ruff check`, `ruff format --check` and `mypy src` in `backend/` before each backend commit.
- Never stage `frontend/.gitignore`, `.impeccable/`, `.superpowers/`, `frontend/.impeccable/` or `release-manager.code-workspace`. Commit format `type(scope): summary`, no co-author lines.

## Review Focus

1. A PR link copied from GitHub's Files tab or a comment permalink (`…/pull/12/files`, `…/pull/12#issuecomment-9`) is accepted and stored as the plain PR URL. Pinned in Task 1.
2. The same PR typed with different capitalisation (`Litmoscorp/litmos_core`) is refused as a duplicate, including by the database if two requests race. Pinned in Task 3.
3. Editing a PR into one already on the release gets the duplicate message, not a 500. Pinned in Task 3.
4. The migration skips links that are GitHub but not PRs (`/tree/2523`), non-GitHub links and duplicate PRs, and leaves every `release_link` row in place. Pinned in Task 2.
5. History written before this change (a Git branch change, a link added) still reads as it did. Pinned in Task 4.

---

### Task 1: Parse a GitHub PR link

**Files:**
- Modify: `backend/src/release_manager/domain/releases.py`
- Test: `backend/tests/test_release_schema.py`

**Interfaces:**
- Produces: `PullRequestRef` (frozen dataclass: `owner: str`, `repo: str`, `number: int`, with properties `url -> str` (canonical) and `ref -> str` (`"owner/repo#number"`) and `key -> str` (`ref.lower()`)); `parse_pull_request_url(raw: str) -> PullRequestRef`, raising `InvalidReleaseText(PULL_REQUEST_URL_MESSAGE, field="url")`; constants `MAX_PULL_REQUESTS = 20`, `PULL_REQUEST_URL_MESSAGE`, `TOO_MANY_PULL_REQUESTS_MESSAGE`, `PULL_REQUEST_DUPLICATE_MESSAGE`, with the Global Constraints' copy.

- [ ] **Step 1: Write the failing tests** `test_pull_request_url_accepts_and_canonicalises` and `test_pull_request_url_rejects`:

```python
@pytest.mark.parametrize(
    "raw",
    [
        "https://github.com/example-org/example.repo/pull/11057",
        " http://www.GitHub.com/example-org/example.repo/pull/11057/ ",
        "https://github.com/example-org/example.repo/pull/11057/files",
        "https://github.com/example-org/example.repo/pull/11057#issuecomment-9",
        "https://github.com/example-org/example.repo/pull/11057?w=1",
    ],
)
def test_pull_request_url_accepts_and_canonicalises(raw: str) -> None:
    pr = parse_pull_request_url(raw)
    assert (pr.owner, pr.repo, pr.number) == ("example-org", "example.repo", 11057)
    assert pr.url == "https://github.com/example-org/example.repo/pull/11057"
    assert pr.ref == "example-org/example.repo#11057"
    assert pr.key == "example-org/example.repo#11057"


@pytest.mark.parametrize(
    "raw",
    [
        "", "   ", "github.com/o/r/pull/1", "ftp://github.com/o/r/pull/1",
        "https://gitlab.com/o/r/pull/1", "https://github.com.evil.example/o/r/pull/1",
        "https://github.com/o/r/tree/2523", "https://github.com/o/r/pulls",
        "https://github.com/o/r/pull/0", "https://github.com/o/r/pull/01",
        "https://github.com/o/r/pull/2147483648", "https://github.com/o/r/pull/x",
        "https://github.com/o/../pull/1", "https://github.com/o/r b/pull/1",
        "https://github.com/" + "o" * 101 + "/r/pull/1",
        "https://github.com/o/r/pull/1/" + "x" * 2_000,
    ],
)
def test_pull_request_url_rejects(raw: str) -> None:
    with pytest.raises(InvalidReleaseText) as exc:
        parse_pull_request_url(raw)
    assert str(exc.value) == PULL_REQUEST_URL_MESSAGE
    assert exc.value.field == "url"
```

Also assert the copy: `PULL_REQUEST_URL_MESSAGE == "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>."`.

- [ ] **Step 2: Run** `cd backend && .venv/Scripts/pytest -W error -q tests/test_release_schema.py -k pull_request`. Expected: FAIL (ImportError on `parse_pull_request_url`).
- [ ] **Step 3: Implement** in `domain/releases.py`: trim, check length and whitespace, then one full-match regex (case-insensitive host only) on the whole string, `^https?://(?:www\.)?github\.com/(owner)/(repo)/pull/([1-9][0-9]*)(?:[/?#].*)?$` with owner and repo as `[A-Za-z0-9._-]{1,100}`; reject repo `.`/`..` and numbers above 2,147,483,647.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(releases): parse GitHub pull request links`.

### Task 2: Table, migration, and Git branch removed from the backend

**Files:**
- Create: `backend/alembic/versions/0015_release_pull_requests.py`
- Modify: `backend/src/release_manager/models/release.py`, `models/__init__.py` (export), `domain/releases.py` (remove `normalize_branch`, `BRANCH_MAX`, `BRANCH_MESSAGE`), `api/schemas/releases.py`, `api/releases.py`, `services/releases.py`, `services/release_setup.py`
- Test: `backend/tests/test_release_pull_request_migration.py` (new), `test_release_schema.py`, `test_releases.py`, `test_release_create.py`, `test_release_owner.py`

**Interfaces:**
- Consumes: nothing from Task 1 at runtime. The migration carries its own frozen copy of the URL regex (migrations must not import app code that may change later).
- Produces: model `ReleasePullRequest` (`id`, `release_id` FK `release.id` CASCADE, `owner` String(100), `repo` String(100), `number` Integer with check `number > 0`, `ref_key` String(220), `url` String(2000), `added_by` FK `user.id` RESTRICT, `created_at` timestamptz `clock_timestamp()`); unique constraint `uq_release_pull_request_ref` on `(release_id, ref_key)`; index `ix_release_pull_request_release_id_created_at`. `Release.git_branch` no longer exists. `ReleaseLink` stays as a model, with a comment that the table is kept for a future other-links field and has no routes.
- Ruling for the builder: the spec's case-insensitive uniqueness is implemented as a stored `ref_key` (`PullRequestRef.key`) under a plain unique constraint, not an expression index, because `test_orm_metadata_matches_migrations` compares metadata and Alembic warns on expression indexes, which `-W error` turns into failures.

- [ ] **Step 1: Write the failing migration test** `test_migration_copies_github_pr_links_and_drops_branch`, modelled on `test_migration_backfills_owner_from_created_by` in `test_release_owner.py` (scratch database, its own fixture). At 0014 insert one user, release `2523` with `git_branch='release/2523'`, and links with `created_at` values: `https://github.com/example-org/core/pull/7/files` (t1), `https://github.com/Example-Org/Core/pull/7` (t2, duplicate), `https://github.com/example-org/core/tree/2523` (t3), `https://jira.example.com/x` (t4), `https://github.com/example-org/secrets/pull/217` (t5). Upgrade to 0015 and assert:
  - `release_pull_request` holds exactly two rows: `(example-org, core, 7, https://github.com/example-org/core/pull/7, created_at t1)` and `(example-org, secrets, 217, …, t5)`, both with `added_by` = the release's `created_by` and `ref_key` lowercase.
  - `release_link` still has all five rows.
  - `release` has no `git_branch` column.
  - Downgrade to 0014: `git_branch` is back (empty string for the release) and `release_pull_request` is gone.
- [ ] **Step 2: Update the existing tests for Git branch's removal:** drop `git_branch` from request bodies, expected bodies and expected audit `changes` in `test_releases.py`, `test_release_create.py` and `test_release_owner.py`; delete the `git_branch` validation cases (`test_releases.py:107`), `test_branch_and_reason_rules`'s branch half in `test_release_schema.py`, and the update cases that only change the branch (swap them to `summary_md` where the test is about something else, such as staleness or no-ops). Add one assertion that `POST /api/v1/releases` with `git_branch` is now a 422 (`extra="forbid"`).
- [ ] **Step 3: Run** `cd backend && .venv/Scripts/pytest -W error -q tests/test_release_pull_request_migration.py tests/test_releases.py tests/test_release_create.py tests/test_release_owner.py tests/test_release_schema.py`. Expected: FAIL (no revision 0015; `git_branch` still accepted).
- [ ] **Step 4: Implement** the revision `0015` (Revises `0014`): create the table and constraints; copy links in Python inside the migration (select `release_link` joined to `release.created_by`, order by `release_id, created_at, id`, parse with the frozen regex, skip non-matches and already-seen `(release_id, ref_key)`); drop `release.git_branch`. Downgrade: add `git_branch String(200) NOT NULL DEFAULT ''`, drop the table. Then the model, and remove `git_branch` from schemas, routes, `services.releases.create`/`update` (and its audit diff and `RELEASE_CREATED` payload) and `services.release_setup.create_release`.
- [ ] **Step 5: Run** the full backend suite and checks: `.venv/Scripts/pytest -W error -q`, `ruff check`, `ruff format --check`, `mypy src`. Expected: all pass, including `test_orm_metadata_matches_migrations`.
- [ ] **Step 6: Regenerate** `openapi.json` and `schema.ts` (Global Constraints). The frontend won't typecheck until Task 5; that's expected.
- [ ] **Step 7: Commit** `feat(releases): release_pull_request table; drop the Git branch`.

### Task 3: PR routes replace link routes

**Files:**
- Modify: `backend/src/release_manager/services/releases.py`, `api/releases.py`, `api/schemas/releases.py`, `domain/audit_actions.py`, `domain/releases.py` (remove `normalize_link_label`, `LINK_LABEL_MAX`, `LINK_LABEL_MESSAGE`, `MAX_LINKS`, `TOO_MANY_LINKS_MESSAGE`; keep `normalize_link_url`, `LINK_URL_MAX`, `LINK_URL_MESSAGE`, which the pipeline URL uses)
- Test: `backend/tests/test_releases.py`, `test_audit_coverage.py`, `test_release_schema.py`

**Interfaces:**
- Consumes: `parse_pull_request_url`, `PullRequestRef`, the constants (Task 1); `ReleasePullRequest` (Task 2).
- Produces: `add_pull_request(db, actor, version, *, pr: PullRequestRef) -> ReleasePullRequest`; `update_pull_request(db, actor, version, pull_request_id: uuid.UUID, *, pr: PullRequestRef) -> ReleasePullRequest`; `remove_pull_request(db, actor, version, pull_request_id: uuid.UUID) -> None`; `ReleaseDetail.pull_requests: list[ReleasePullRequest]` in place of `links`; schemas `PullRequestRequest {url}` (a `PullRequestUrl` annotated type whose `BeforeValidator` turns the string into a `PullRequestRef` through `_friendly`-style error mapping with type `url_invalid`, and whose OpenAPI type stays `string`, `maxLength` 2000) and `PullRequestOut`; audit constants `RELEASE_PULL_REQUEST_ADDED/UPDATED/REMOVED`.

- [ ] **Step 1: Write the failing tests** in `test_releases.py`, replacing the four link tests and the link cases inside the read-only, permission and 404 tests (`test_releases.py:246–260`, `:497–513`, `:557–560`) with their PR equivalents:
  - `test_pull_requests_add_update_remove_and_order`: add `https://github.com/example-org/core/pull/11057/files` then `…/secrets/pull/217` → 201 bodies `{"id", "owner": "example-org", "repo": "core", "number": 11057, "url": "https://github.com/example-org/core/pull/11057"}`; detail lists them in that order with `row_version == 3`; audit added `{"pull_request": "example-org/core#11057", "url": "https://github.com/example-org/core/pull/11057"}`. PATCH the second to `…/secrets/pull/218` → 200, audit updated `{"pull_request": {"from": "example-org/secrets#217", "to": "example-org/secrets#218"}}`, `row_version == 4`. PATCH it again with `…/secrets/pull/218/commits` → 200, no new audit event, `row_version` still 4. DELETE → 204, audit removed `{"pull_request": "example-org/core#11057"}`. Unknown id → 404 for PATCH and DELETE; another release's PR → 404; unknown release → 404.
  - `test_pull_request_duplicates_refused`: after adding `…/example-org/core/pull/7`, POST `https://github.com/Example-Org/CORE/pull/7` → 422 `{"code": "pull_request_duplicate", "message": "This PR is already on the release.", "fields": [{"field": "url", "message": "This PR is already on the release."}]}`; add `…/core/pull/8`, then PATCH it to `…/core/pull/7` → the same 422, and the row still reads #8. A second release can add `…/core/pull/7`.
  - `test_pull_request_duplicate_race_maps_to_duplicate`: with `monkeypatch` making the service's duplicate pre-check find nothing, a second add of the same PR still returns the 422 above (the unique constraint caught inside a savepoint), not a 500. Model it on `test_create_race_maps_to_version_taken`.
  - `test_pull_request_url_rules` (parametrised over `"https://jira.example.com/x"`, `"https://github.com/o/r/tree/2523"`, `""`): 422 with `{"field": "url", "message": PULL_REQUEST_URL_MESSAGE}` in `fields`.
  - `test_max_20_pull_requests`: 20 adds succeed; the 21st → 422 `too_many_pull_requests`, "A release can have at most 20 PRs."
  - Read-only: POST, PATCH and DELETE on a cancelled release → 409 `release_read_only`. Permission: a Contributor gets 403 on all three.
  - `test_audit_coverage.py`: replace the three link `MUTATING_ROUTES` entries with `add-release-pull-request`, `update-release-pull-request`, `remove-release-pull-request` on the new templates (`{pull_request_id}`), and the context's `link` with a `ReleasePullRequest`.
  - `test_release_schema.py`: delete `test_link_label_rules`; keep `test_link_url_rules` (pipeline URLs use it); keep `test_cascade_deletes_links_and_entries` and add a `ReleasePullRequest` to it.
- [ ] **Step 2: Run** `.venv/Scripts/pytest -W error -q tests/test_releases.py tests/test_audit_coverage.py tests/test_release_schema.py`. Expected: FAIL (404 on the new routes).
- [ ] **Step 3: Implement** the services (lock, `ensure_writable`, count against `MAX_PULL_REQUESTS`, duplicate check on `ref_key` excluding the row being edited, insert/update inside `db.begin_nested()` mapping an `IntegrityError` on `uq_release_pull_request_ref` to the duplicate error, `_touch`, `_record`); a no-op update is one whose new `ref_key` and `url` equal the stored ones. Routes, schemas and `ReleaseOut.pull_requests`; remove the link routes, services, schemas and `ReleaseOut.links`.
- [ ] **Step 4: Run** the full backend suite and checks (as Task 2 Step 5). Expected: all pass.
- [ ] **Step 5: Regenerate** `openapi.json` and `schema.ts`.
- [ ] **Step 6: Commit** `feat(releases): PR routes replace release links`.

### Task 4: The PRs section

**Files:**
- Create: `frontend/src/releases/ReleasePullRequests.tsx` (replaces `ReleaseLinks.tsx`, deleted with `git rm`)
- Modify: `frontend/src/releases/api.ts`, `ReleaseOverview.tsx`, `frontend/src/admin/audit/describe.ts`, `frontend/src/app/base.css`
- Test: `ReleasePage.test.tsx`, `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `PullRequestOut`, `PullRequestRequest` from `schema.ts`.
- Produces: `type ReleasePullRequest = components["schemas"]["PullRequestOut"]`; `useAddPullRequest(version)`, `useUpdatePullRequest(version)` (body `{id, url}`), `useRemovePullRequest(version)` on paths `/pull-requests` and `/pull-requests/{id}`, built with `useReleaseWrite` like the link hooks they replace; `ReleasePullRequests({release, editable, held})`.

- [ ] **Step 1: Write the failing tests.** In every release fixture (`ReleasePage`, `ReleasesPage`, `ReleaseCompletion`, `RunbookTab` tests) replace `links: [...]` with `pull_requests: [...]`; leave `git_branch` for Task 5. Then in `ReleasePage.test.tsx`, replace "shows overview with rendered summary and links", "renders links safely" and "adds and removes a link" (and the "Add link" absences at `:604` and `:656` → "Add PR"; `editSection` noun `"links"` → `"PRs"`):
  - "shows the release's PRs": fixture `pull_requests` with `example-org/core #11057` and `example-org/secrets #217`; region "PRs" has links named "core #11057" and "secrets #217" with `href` the canonical URLs, `target="_blank"`, `rel="noopener noreferrer"`; each row's meta reads "example-org"; each row has an `svg[aria-hidden="true"]`. Empty fixture shows "No PRs yet."
  - "adds, edits and removes a PR": Edit PRs → Add PR → form "Add PR" has one textbox, "Pull request link", focused, with the hint; submit posts `{url}` (trimmed) to `/pull-requests`, announces "PR added."; Edit core #11057 → form "Edit core #11057", field prefilled with the URL; changing to `…/core/pull/11058` patches `{url}` and announces "PR saved."; Save with the URL unchanged sends nothing and closes; Remove secrets #217 → question `Remove "secrets #217" from this release?` → Remove → DELETE, "PR removed.".
  - "shows the server's reason under the field": a 422 with `fields: [{field: "url", message: "This PR is already on the release."}]` shows that message under "Pull request link" and focuses the field.
  - `AuditLogPage.test.tsx`: `release.pull_request_added` `{pull_request: "example-org/core#11057", url}` → "PR example-org/core#11057 added to release 2523"; `release.pull_request_updated` `{pull_request: {from: "example-org/secrets#217", to: "example-org/secrets#218"}}` → "PR example-org/secrets#217 changed to example-org/secrets#218 on release 2523" with no change lines; `release.pull_request_removed` → "PR example-org/core#11057 removed from release 2523". Keep the existing `git_branch` and `release.link_*` cases unchanged; they must still pass.
- [ ] **Step 2: Run** `npm test -- --run src/releases/ReleasePage.test.tsx src/admin/audit`. Expected: FAIL (no "PRs" region).
- [ ] **Step 3: Implement** `ReleasePullRequests` from `ReleaseLinks` (same edit mode, held caption, dirty reporting, focus return, `ConfirmStrip`), with one `Field` (`type="url"`, `maxLength={2000}`, `autoComplete="off"`, `spellCheck={false}`, `required`). Row: `.pr-row-body` flex with the mark (`.pr-mark`: 16px, `color: var(--muted)`, `margin-top: 1px`, `flex: none`, 10px gap) then the name link (`entry-name link-label`) and the owner meta (`entry-meta`). Remove `safeHref`/`hostOf` (PR URLs are canonical https from the server). `describe.ts`: the three sentences above. Update `ReleaseOverview` to render `ReleasePullRequests`.
- [ ] **Step 4: Run** `npm test -- --run`, `npm run lint`, `npx prettier --check src`. Expected: all pass. `npm run typecheck` still fails, only on `git_branch` (Task 5 removes it).
- [ ] **Step 5: Look at it** (impeccable skill, narrow refinement on the incumbent system): the release page at 1280px and 1024px with three PRs, at rest and in edit mode with the add form open, against the approved mockup `.superpowers/brainstorm/1887-1797570713/content/prs-demo-v2.html` (option A). Fix what the look shows.
- [ ] **Step 6: Commit** `feat(web): PRs section replaces Links`.

### Task 5: Git branch leaves the frontend

**Files:**
- Modify: `frontend/src/releases/ReleasePage.tsx`, `EditReleaseForm.tsx`, `CreateReleaseForm.tsx`, `frontend/src/app/base.css` (remove `.release-branch`)
- Test: `ReleasePage.test.tsx`, `ReleasesPage.test.tsx`, `ReleaseCompletion.test.tsx`, `RunbookTab.test.tsx`

**Interfaces:**
- Consumes: the regenerated `schema.ts` (no `git_branch`); Task 4's fixtures.

- [ ] **Step 1: Update the tests:** remove `git_branch` from every fixture and expected body; replace the Edit release tests that type into "Git branch" (`ReleasePage.test.tsx:327`, `:367`, `:402`) with the same scenarios on Summary; replace the create-form branch tests (`ReleasesPage.test.tsx:408`, `:758`, `:1063`) with an assertion that the Details panel has no "Git branch" field. In the release head test, assert the meta line's text is exactly the status, the separator and "Owner: …" (no branch).
- [ ] **Step 2: Run** `cd frontend && npm test -- --run src/releases`. Expected: FAIL (the forms still render Git branch).
- [ ] **Step 3: Implement:** remove the field, state, dirty check, error mapping and request key from both forms; remove the branch from the release head. In Create release, Version and Release owner sit side by side in `.create-details`' two columns (owner moves up beside Version), Summary across beneath.
- [ ] **Step 4: Run** `npm test -- --run`, `npm run typecheck`, `npm run lint`, `npx prettier --check src`, `npm run build`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): remove the Git branch field`.

### Task 6: End-to-end test and design docs

**Files:**
- Modify: `e2e/tests/releases.spec.ts`, `e2e/tests/release-night.spec.ts`, `e2e/tests/runbooks.spec.ts`, `DESIGN.md`

- [ ] **Step 1: Update the e2e tests:** remove every `getByLabel("Git branch").fill(…)` line. In `releases.spec.ts` step 2, `startEditing(ap, "PRs")` (widen the helper's noun type), click "Add PR", fill "Pull request link" with `https://github.com/example-org/core/pull/1/files`, submit "Add PR", and expect the link named "core #1" with `href` `https://github.com/example-org/core/pull/1`.
- [ ] **Step 2: Run** `bash scripts/e2e.sh`. Expected: all pass (10 tests). Afterwards check the dev backend still answers `localhost:8000/readyz`, and restart it if not.
- [ ] **Step 3: Update `DESIGN.md`:** every "Links" in the release page sections becomes "PRs" (lines 282, 328, 410, 425, 441, 442, 443, 447), the entry-rows paragraph describes the PR row (GitHub mark, "{repo} #{number}" in the entry link style, owner as the meta line), the Links form paragraph becomes the PRs form (one "Pull request link" field and its hint), and Git branch leaves the Edit release (line 438: Release owner, then Summary) and Create release (line 446: Version and "Release owner" side by side) descriptions.
- [ ] **Step 4: Commit** `test(e2e): PRs in place of links and Git branch` and `docs(design): PRs section; no Git branch` (two commits).

## Before the PR

- A read-only count of production releases with a Git branch, so the loss is known before merge: `select count(*) from release where git_branch <> ''` (offered to the user in the spec).
