# Automated PR Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A release finds its PRs on GitHub by itself: in the repos of its components and in an Administrator's "Always check" list, from the release's branch (default: its version).

**Architecture:** Part 1 adds the inputs: `component.github_repo`, `release.branch`, and `github_settings.pr_detection_enabled` / `always_check_repos`, plus the tables detection needs (`release_repo_scan`, `release_pull_request_dismissal`, `release_pull_request.source`). Part 2 adds `services/pr_detection.py`. When `GET /api/v1/releases/{version}` is served, it works out whether anything is due and, if so, queues one background task. That task reconciles (drops detected PRs whose repo is no longer wanted) and then looks in each due repo with `GET /repos/{o}/{r}/pulls?head={o}:{branch}&state=all`. It uses the merge check's claim, lock and "no transaction across a GitHub call" pattern.

**Tech Stack:** FastAPI (sync), SQLAlchemy 2, Alembic, PostgreSQL; React + TypeScript, TanStack Query, Vitest + MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-automated-pr-detection-design.md`

## Global Constraints

- Two PRs off `main`, in order: **PR 1 = Tasks 1–7** (inputs; nothing is detected), **PR 2 = Tasks 8–12** (detection). Before pushing, check that the PR is still open (memory: the user merges fast; if it's MERGED, re-land on a fresh branch).
- One new Alembic revision, `0019`, `down_revision = "0018"`, in PR 1. PR 2 adds no migration.
- Repo format: `owner/repo`, characters `[A-Za-z0-9._-]` in each part. Also accepts `https://github.com/owner/repo` with optional `http`, `www.`, trailing `/` or `.git`. Stored as `owner/repo`; `repo_key` = `owner/repo` lowercased. Invalid: 422 code `github_repo_invalid`, "Enter a GitHub repository, like example-org/example-repo."
- Branch: 1–255 characters; no whitespace, no `..`, no leading `-` or `/`, no trailing `/` or `.lock`, none of `~^:?*[\`. Invalid: 422 field `branch`, code `branch_invalid`, "Enter a Git branch name, like 2701."
- Always check list: at most 20 entries; case-insensitive duplicates collapse to the first. More than 20: 422 `too_many_repos`, "At most 20 repositories.", field `always_check_repos`.
- PATCH on a detected PR: 409 `pull_request_detected`, "This PR was found on GitHub and can't be edited. Remove it instead."
- New audit actions, actor-less: `release.pull_request_detected` `{pull_request: "owner/repo#n", branch, status}` and `release.pull_request_dropped` `{pull_request, repo: "owner/repo", reason: "repo_not_on_release"}`. History copy: "Found example-repo #12 on branch 2701" and "Dropped example-repo #12: the release no longer checks example-org/example-repo"; actor "GitHub check".
- Existing events gain fields: `release.updated` `changes.branch = {from, to}` (+ `changes.detected_pull_requests_removed: [ref…]` when non-empty); `release.pull_request_removed` `changes.dismissed = true` for a detected PR; `github.settings_updated` `changes.pr_detection_enabled`, `changes.always_check_repos` as `{from, to}`; `component.updated` diff includes `github_repo`.
- Copy: settings toggle "Automated PR detection", help "Find each release's PRs in the GitHub repositories of its components."; Always check hint "Repositories every release looks in, as well as its components'."; component field "GitHub repository", hint "Like example-org/example-repo. Releases with this component look here for their PRs."; Edit release "Branch", hint "Releases look for PRs from this branch. Usually the version."; detected row caption "{owner} · found on GitHub"; can't check "Can't check {owner}/{repo}: GitHub couldn't find it, or the token can't see it."; limit "Some PRs weren't added: a release can have at most 20 PRs."; empty state when detection is on and repos are wanted: "No PRs from branch {branch} yet."
- Permissions: component repo `MANAGE_CATALOGUE`; branch `MANAGE_RELEASES`; toggle and list `MANAGE_SYSTEM`; PR remove `MANAGE_RELEASES` (unchanged).
- AGENTS.md: one audit event per mutating route (background writes exempt, tested); `row_version`; regenerate `frontend/src/api/openapi.json` + `schema.ts` in every task that changes the API (`cd backend && .venv/Scripts/release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `cd frontend && npm run -s gen:api`); `-W error`; placeholders `example-org/example-repo`, `sam.okafor`, `github_pat_example`.
- Backend test command: `cd backend && .venv/Scripts/pytest.exe -W error <path> -q`; lint `ruff check`, `ruff format --check`, `mypy src`. Frontend: `cd frontend && npx vitest run <path>`, `npm run -s lint`, `npx tsc -b`.

## Review Focus

1. Two components share a repo and one is removed: the detected PRs stay. Remove the last one and they go. Pinned in Task 9 (`test_reconcile_keeps_repo_while_any_component_uses_it`).
2. Case: one component says `Example-Org/Repo` and another (or the Always check list) says `example-org/repo`. That must give one look and one set of PRs, and nothing dropped. Pinned in Task 9 (`test_wanted_repos_collapse_case`).
3. A PR someone already added by hand is found by detection: it stays manual, with no duplicate and no audit event. Pinned in Task 10 (`test_look_leaves_manual_pr_alone`).
4. The branch is changed, or the release is completed, while a look is waiting on GitHub: nothing from the old branch is written. Pinned in Task 10 (`test_look_discards_answer_after_branch_change`, `test_look_writes_nothing_once_read_only`).
5. A detected PR is dismissed, then its component is removed and added again: the PR stays dismissed. Adding it by hand clears the dismissal. Pinned in Task 11 (`test_dismissal_survives_component_round_trip`, `test_manual_add_clears_dismissal`).

---

## PR 1: inputs

### Task 1: Migration 0019 and models

**Files:**
- Create: `backend/alembic/versions/0019_pr_detection.py`
- Modify: `backend/src/release_manager/models/component.py`, `models/release.py`, `models/github_settings.py`, `models/__init__.py`
- Test: `backend/tests/test_pr_detection_migration.py` (scratch-DB pattern from `test_release_pull_request_migration.py`)

**Interfaces:**
- Produces:
  - `Component.github_repo: Mapped[str]` (`String(201)`, default/server_default `""`).
  - `Release.branch: Mapped[str]` (`String(255)`, not null).
  - `ReleasePullRequest.source: Mapped[str]` (`String(16)`, server_default `"manual"`, check `source IN ('manual','detected')`); `added_by: Mapped[uuid.UUID | None]`; check `ck_release_pull_request_manual_has_adder`: `source <> 'manual' OR added_by IS NOT NULL`.
  - `ReleaseRepoScan` (`release_repo_scan`): `release_id` (FK cascade), `repo_key String(201)`, PK both; `owner String(100)`, `repo String(100)`, `scanned_at timestamptz null`, `result String(16) null` (check `ok`/`unknown`), `branch String(255) null`, `limit_reached bool` default false.
  - `ReleasePullRequestDismissal` (`release_pull_request_dismissal`): `release_id` (FK cascade), `ref_key String(220)`, PK both; `dismissed_by` FK user RESTRICT, `dismissed_at timestamptz` server_default `clock_timestamp()`.
  - `GitHubSettings.pr_detection_enabled: Mapped[bool]` (server_default false); `always_check_repos: Mapped[list[str]]` (`ARRAY(String(201))`, server_default `'{}'`).

- [ ] **Step 1: Write the failing test** `test_migration_0019_backfills_branch_and_marks_prs_manual`: upgrade to `0018`, insert a user, a release `version="2701"` and one `release_pull_request`, upgrade to `0019`. Assert `release.branch == "2701"`, the PR `source == "manual"`, `component.github_repo == ""` for a pre-existing component, `github_settings.pr_detection_enabled is False` and `always_check_repos == []`. Downgrade to `0018` succeeds and drops the two new tables.
- [ ] **Step 2: Run** `.venv/Scripts/pytest.exe -W error tests/test_pr_detection_migration.py -q`. Expected: FAIL (revision 0019 not found).
- [ ] **Step 3: Implement** the revision. Add `release.branch` nullable, `UPDATE release SET branch = version`, then make it NOT NULL (safe on live rows). Then the models above. Downgrade: refuse when a detected PR exists (`added_by` null can't go back to NOT NULL); otherwise drop in reverse.
- [ ] **Step 4: Run** the migration test and the whole backend suite. Expected: PASS (existing factories still create releases: give `Release(...)` call sites `branch=version` where they construct rows directly).
- [ ] **Step 5: Commit** `feat(db): tables and columns for PR detection (0019)`

### Task 2: Repo and branch rules (domain)

**Files:**
- Modify: `backend/src/release_manager/domain/catalogue.py` (repo), `domain/releases.py` (branch)
- Test: `backend/tests/test_catalogue_schema.py`, `backend/tests/test_release_schema.py`

**Interfaces:**
- Produces: `normalize_github_repo(raw: str) -> str` in `domain/catalogue.py` (returns `""` for blank, `owner/repo` otherwise; raises `InvalidCatalogueText(GITHUB_REPO_MESSAGE)`); `repo_key(repo: str) -> str` (lowercase); `GITHUB_REPO_MAX = 201`. `normalize_branch(raw: str) -> str` in `domain/releases.py` (strips surrounding whitespace; raises `InvalidReleaseInput(BRANCH_MESSAGE, field="branch")`, the existing error class at line 75); `BRANCH_MAX = 255`.

- [ ] **Step 1: Write the failing tests** (parametrised):
  - `test_github_repo_accepts`: `"example-org/example-repo"`, `" example-org/example-repo "`, `"https://github.com/example-org/example-repo"`, `"http://www.github.com/example-org/example-repo.git"`, `"https://github.com/example-org/example-repo/"` all give `"example-org/example-repo"`; `""` gives `""`.
  - `test_github_repo_rejects`: `"example-repo"`, `"a/b/c"`, `"example org/repo"`, `"https://gitlab.com/a/b"`, `"a/b?x"` raise with the message "Enter a GitHub repository, like example-org/example-repo."
  - `test_branch_accepts`: `"2701"`, `"release/2701"`, `"hotfix-2701.1"`.
  - `test_branch_rejects`: `""`, `"a b"`, `"a..b"`, `"-x"`, `"/x"`, `"x/"`, `"x.lock"`, `"a~b"`, `"a:b"`, `"a*b"`, `"a[b"`, `"a\\b"`, `"x" * 256`, each with "Enter a Git branch name, like 2701."
- [ ] **Step 2: Run** them. Expected: FAIL (import errors).
- [ ] **Step 3: Implement** both functions as one regex each plus the explicit suffix/`..` checks.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(domain): GitHub repository and branch rules`

### Task 3: Component GitHub repository (API)

**Files:**
- Modify: `backend/src/release_manager/api/schemas/catalogue.py` (`CatalogueGitHubRepo` annotated type with error type `github_repo_invalid`; `github_repo` on create, update and `ComponentOut`), `services/components.py` (`create(..., github_repo: str = "")`, `update(..., github_repo: str | None)`; included in the audit diff), `api/components.py`
- Regenerate: `openapi.json`, `schema.ts`
- Test: `backend/tests/test_components.py`

**Interfaces:**
- Produces: `ComponentOut.github_repo: str`; request field `github_repo` (optional on create, default `""`; optional on update, `""` clears it).

- [ ] **Step 1: Write the failing tests:** `test_create_component_with_github_repo` (a pasted URL is stored as `example-org/example-repo`, the response echoes it); `test_update_component_github_repo_audits_change` (`component.updated` changes `{"github_repo": {"from": "", "to": "example-org/example-repo"}}`); `test_update_component_same_repo_is_no_op` (no audit event, `row_version` unchanged); `test_component_github_repo_invalid` (422, `code == "github_repo_invalid"`, `fields[0].field == "github_repo"`).
- [ ] **Step 2: Run** `tests/test_components.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement**, following how `team` flows through schema → service → audit diff.
- [ ] **Step 4: Run** the tests and `tests/test_audit_coverage.py`. Expected: PASS. Regenerate the OpenAPI files.
- [ ] **Step 5: Commit** `feat(catalogue): GitHub repository on components`

### Task 4: Release branch (API)

**Files:**
- Modify: `backend/src/release_manager/services/releases.py` (`create` sets `branch=version`; `update(..., branch: str | None = None)`), `api/schemas/releases.py` (`UpdateReleaseRequest.branch`, `ReleaseOut.branch`, `ReleaseSummaryOut.branch`), `api/releases.py`
- Regenerate: `openapi.json`, `schema.ts`
- Test: `backend/tests/test_releases.py`

**Interfaces:**
- Consumes: `normalize_branch` (Task 2); `ReleaseRepoScan`, `ReleasePullRequest.source` (Task 1).
- Produces: `releases.update` with `branch`. A changed branch, in the same transaction: deletes every `source == "detected"` PR on the release, sets `scanned_at = NULL` on its `release_repo_scan` rows, and records `changes.branch` and `changes.detected_pull_requests_removed` (only when the list is non-empty) in the one `release.updated` event. Dismissals are untouched.

- [ ] **Step 1: Write the failing tests:** `test_new_release_branch_is_version` (create `2701` → `branch == "2701"` in `ReleaseOut` and the list); `test_update_branch` (PATCH `{"branch": "release/2701", "row_version": n}` → 200, `row_version` bumped, audit `changes.branch == {"from": "2701", "to": "release/2701"}`); `test_update_branch_drops_detected_prs_only` (insert a manual and a detected PR plus a scan row directly; after the PATCH the manual PR remains, the detected one is gone, `scanned_at` is null, audit lists `["example-org/example-repo#12"]`); `test_update_branch_invalid` (422 `branch_invalid`); `test_update_branch_read_only` (completed release → 409 `release_read_only`); `test_update_branch_stale` (409 `stale_row_version`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Delete detected PRs with one `delete(...).returning(owner, repo, number)` so the refs come back for the audit.
- [ ] **Step 4: Run** `tests/test_releases.py tests/test_release_create.py -q`. Expected: PASS. Regenerate the OpenAPI files.
- [ ] **Step 5: Commit** `feat(releases): branch on a release, defaulting to the version`

### Task 5: Detection settings (API)

**Files:**
- Modify: `backend/src/release_manager/api/schemas/system_settings.py` (`GitHubSettingsRequest`: `recheck_minutes`, `pr_detection_enabled: bool | None = None`, `always_check_repos: list[str] | None = None`; `GitHubSettingsOut` gains both), `services/github_settings.py` (`update_settings(db, actor, *, row_version, recheck_minutes: int | None = None, pr_detection_enabled: bool | None = None, always_check_repos: list[str] | None = None)`), `api/system_settings.py`
- Regenerate: `openapi.json`, `schema.ts`
- Test: `backend/tests/test_github_settings.py`

**Interfaces:**
- Consumes: `normalize_github_repo`, `repo_key` (Task 2).
- Produces: `GitHubSettingsOut.pr_detection_enabled: bool`, `always_check_repos: list[str]`. `recheck_minutes` becomes optional on the request (the frontend sends all three; omitting one leaves it unchanged).

- [ ] **Step 1: Write the failing tests:** `test_enable_pr_detection_audits` (`changes == {"pr_detection_enabled": {"from": False, "to": True}}`); `test_always_check_repos_normalised` (input `["https://github.com/example-org/secrets", "Example-Org/Secrets", "example-org/other"]` → stored `["example-org/secrets", "example-org/other"]`, one audit event with `always_check_repos {from: [], to: [...]}`); `test_always_check_repo_invalid` (422 `github_repo_invalid`, field `always_check_repos`); `test_always_check_too_many` (21 distinct → 422 `too_many_repos`); `test_github_settings_no_op_writes_no_event`; `test_github_settings_requires_admin` (Release Admin → 403).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Validate the list in the service, so field errors use the existing envelope with `field: "always_check_repos"`.
- [ ] **Step 4: Run** the tests and `tests/test_system_settings.py`. Expected: PASS. Regenerate the OpenAPI files.
- [ ] **Step 5: Commit** `feat(settings): automated PR detection toggle and Always check repos`

### Task 6: Frontend: component repository and release branch

Run this through the impeccable skill (memory: all UI work goes through it), keeping the existing form patterns.

**Files:**
- Modify: `frontend/src/admin/components/ComponentForm.tsx`, `ComponentsPage.tsx`, `admin/components/api.ts`, `frontend/src/releases/EditReleaseForm.tsx`, `ReleaseOverview.tsx` (head shows "Branch"), `frontend/src/admin/audit/describe.ts` (`release.updated` branch change: "Branch changed from 2701 to release/2701"; `component.updated` github_repo)
- Test: `ComponentsPage.test.tsx`, `ReleasePage.test.tsx`, `AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `ComponentOut.github_repo`, `ReleaseOut.branch`, the PATCH bodies (Tasks 3–4).

- [ ] **Step 1: Write the failing tests:** the component form has a "GitHub repository" field with the hint copy, sends `github_repo`, and shows a server `github_repo_invalid` field error under the field; the catalogue list shows `example-org/example-repo` as a caption on the row; the release head shows "Branch" `2701`; Edit release sends `branch` and shows `branch_invalid` under the field; the history line for a branch change reads "Branch changed from 2701 to release/2701".
- [ ] **Step 2: Run** `npx vitest run src/admin/components src/releases/ReleasePage.test.tsx src/admin/audit`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npm run -s lint`, `npx tsc -b`. Expected: PASS, clean.
- [ ] **Step 5: Commit** `feat(web): GitHub repository on components, branch on releases`

### Task 7: Frontend: detection settings; e2e; open PR 1

Through impeccable, as Task 6.

**Files:**
- Modify: `frontend/src/admin/settings/GitHubSettingsSection.tsx`, `admin/settings/api.ts`, `admin/audit/describe.ts` (`github.settings_updated` new fields)
- Test: `SystemSettingsPage.test.tsx`; `e2e/tests/catalogues.spec.ts` (component repo round trip), `e2e/tests/releases.spec.ts` (branch edit)

**Interfaces:**
- Consumes: `GitHubSettingsOut.pr_detection_enabled`, `always_check_repos` (Task 5).

- [ ] **Step 1: Write the failing tests:** the toggle (a labelled checkbox) "Automated PR detection" with its help text; the Always check list shows each repo with a Remove button named "Remove example-org/secrets"; Add takes `owner/repo`; Save sends `{recheck_minutes, pr_detection_enabled, always_check_repos, row_version}`; a server field error shows under the list; the controls are disabled with no token set. After Remove, focus moves to the next row's Remove button, or to the Add field when the list is empty. E2E: create a component with a repo and see it on the catalogue; edit a release's branch and see it in the head.
- [ ] **Step 2: Run** vitest and `npx playwright test e2e/tests/catalogues.spec.ts e2e/tests/releases.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep one Save for the whole GitHub section (DESIGN.md: one filled button per panel).
- [ ] **Step 4: Run** all frontend tests, lint, tsc, the full backend suite, and the two e2e specs. Expected: all PASS. Afterwards, check that the dev backend is still up (memory: the watcher dies after e2e runs).
- [ ] **Step 5: Commit** `feat(web): PR detection settings`; push `feat/pr-detection` and open PR 1, "feat: inputs for automated PR detection". Wait for it to merge before starting PR 2 on a fresh branch from `main` (`feat/pr-detection-2`).

## PR 2: detection

### Task 8: GitHub client: PRs for a branch

**Files:**
- Modify: `backend/src/release_manager/services/github.py`
- Test: `backend/tests/test_github.py`

**Interfaces:**
- Produces: `@dataclass(frozen=True) FoundPull(number: int, url: str, status: PullStatus, merged_at: datetime | None)`; `GitHubClient.pulls_for_branch(owner: str, repo: str, branch: str) -> list[FoundPull] | None`. `None` means the repo can't be seen (404, or a 403 that isn't a rate limit). Raises `GitHubUnauthorized` / `GitHubUnavailable` as `pull_request` does. Status: `merged_at` set → `merged`; `state == "open"` → `open`; else `closed`. The query is `head={owner}:{branch}` URL-encoded with `urllib.parse.quote` (so `release/2701` works), plus `state=all&per_page=100`. If a `Link` header has `rel="next"`, log at INFO and use the first page.

- [ ] **Step 1: Write the failing tests** against the existing local `HTTPServer` fixture: `test_pulls_for_branch_maps_status` (three PRs, merged/open/closed, mapped; request path is `/repos/example-org/example-repo/pulls?head=example-org%3Arelease%2F2701&state=all&per_page=100`); `test_pulls_for_branch_empty` → `[]`; `test_pulls_for_branch_unseen` (404 and non-rate-limit 403) → `None`; `test_pulls_for_branch_transient` (rate-limit 403, 429, 500) → `GitHubUnavailable`; `test_pulls_for_branch_unauthorized` → `GitHubUnauthorized`, token not in the message.
- [ ] **Step 2: Run** `tests/test_github.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** on top of `_get`. Its `_refusal` logging already covers 403/404.
- [ ] **Step 4: Run.** Expected: PASS; lint, mypy clean.
- [ ] **Step 5: Commit** `feat(github): list a repo's PRs for a branch`

### Task 9: Wanted repos, the plan, and reconcile

**Files:**
- Create: `backend/src/release_manager/services/pr_detection.py`
- Modify: `backend/src/release_manager/domain/audit_actions.py` (`RELEASE_PULL_REQUEST_DETECTED`, `RELEASE_PULL_REQUEST_DROPPED`)
- Test: `backend/tests/test_pr_detection.py`

**Interfaces:**
- Consumes: models (Task 1), `repo_key` (Task 2), `pull_request_checks.merge_check_state`.
- Produces:
  - `@dataclass(frozen=True) WantedRepo(owner: str, repo: str, key: str, always_check: bool)`.
  - `wanted_repos(db: Session, release: Release, row: GitHubSettings) -> dict[str, WantedRepo]`, keyed by `repo_key`. Components on the release (archived ones included) with `github_repo != ""`, then the Always check entries. On a key collision the first spelling seen wins, with `always_check` true if either source is the list.
  - `enabled(row: GitHubSettings, state: MergeCheck, release: Release) -> bool`: `row.pr_detection_enabled and state == "on" and release.status not in READ_ONLY`.
  - `@dataclass(frozen=True) Plan(release_id: uuid.UUID, reconcile: bool, due: list[str])`; `plan(db, release, row, state, now) -> Plan | None`. Returns `None` when not enabled or there's nothing to do. `reconcile` is true when a detected PR or scan row has a repo outside the wanted set. `due` lists wanted keys with no scan row, a null `scanned_at`, `scanned_at < now - recheck_minutes`, or a scan `branch != release.branch`.
  - `reconcile(db: Session, release: Release, wanted: dict[str, WantedRepo]) -> None`, run under the caller's release lock. Deletes unwanted detected PRs, one `release.pull_request_dropped` event each with `actor_id=None`, then deletes unwanted scan rows. It never touches manual PRs, the release's `row_version` or `updated_at`.

- [ ] **Step 1: Write the failing tests:** `test_wanted_repos_from_components_and_always_check`; `test_wanted_repos_collapse_case` (component `Example-Org/Repo` + list `example-org/repo` → one entry, `always_check=True`, spelling `Example-Org/Repo`); `test_plan_none_when_disabled_or_no_token_or_read_only`; `test_plan_due_rules` (frozen clock: fresh scan not due, stale due, branch-mismatch due, missing due); `test_reconcile_keeps_repo_while_any_component_uses_it` (two components share a repo, remove one → PR stays; remove the other → PR gone with a `release.pull_request_dropped` event `{pull_request, repo, reason: "repo_not_on_release"}`, `actor_id is None`); `test_reconcile_keeps_always_check_repo`; `test_reconcile_never_drops_manual`; `test_reconcile_leaves_release_row_version`.
- [ ] **Step 2: Run** `tests/test_pr_detection.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS; lint, mypy clean.
- [ ] **Step 5: Commit** `feat(releases): work out which repos a release checks`

### Task 10: The look (background task)

**Files:**
- Modify: `backend/src/release_manager/services/pr_detection.py`
- Test: `backend/tests/test_pr_detection.py` (a `FakeGitHub` with `pulls_for_branch`, monkeypatching `github.client_for` as in `test_pull_request_checks.py`)

**Interfaces:**
- Consumes: `GitHubClient.pulls_for_branch` (Task 8); `wanted_repos`, `reconcile`, `Plan` (Task 9); `pull_request_checks._record_token_failed`. Make it public as `record_token_failed` and update its one caller.
- Produces: `detect(sessions_for: SessionFactory, plan: Plan, secret_key: str) -> None`. This is the background task: it logs failures and never raises. Flow:
  1. Lock the release, re-check `enabled`, run `reconcile`, commit.
  2. For each due key: upsert the scan row (`ON CONFLICT DO NOTHING`), then claim it with a conditional `UPDATE … SET scanned_at=now, branch=release.branch WHERE` it's still due. Commit, then call GitHub with no transaction open.
  3. Re-lock the release. Discard the answer if the release is gone or read-only, if `release.branch` changed, or if the repo is no longer wanted.
  4. Write the answer. `None` → `result="unknown"`. A list → `result="ok"`, and each PR not already on the release (by `ref_key`) and not dismissed is inserted with `source="detected"`, `added_by=None`, canonical URL, status and `merged_at` from the answer, `status_checked_at=now`, and one `release.pull_request_detected` event. Stop inserting at `MAX_PULL_REQUESTS`: set `limit_reached=True` on that scan and log a warning naming the release version and repo. Otherwise set `limit_reached=False`.
  5. `GitHubUnauthorized` → `record_token_failed` and stop. `GitHubUnavailable` → a warning without the token, then stop.

- [ ] **Step 1: Write the failing tests:** `test_look_adds_detected_prs_with_status` (pills set at once, events `{pull_request, branch: "2701", status}`, release `row_version` unchanged); `test_look_leaves_manual_pr_alone`; `test_look_skips_dismissed`; `test_look_unseen_repo_marks_unknown`; `test_look_limit_reached` (18 manual + 3 found → 2 inserted, `limit_reached`, warning logged); `test_look_claim_prevents_double_call` (two `detect` runs on one plan → one GitHub call); `test_look_discards_answer_after_branch_change` (the fake changes `release.branch` during the call → nothing inserted); `test_look_writes_nothing_once_read_only`; `test_look_unauthorized_records_token_failed`; `test_look_unavailable_leaves_state` (warning logged, `github_pat_example` not in `caplog.text`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and `tests/test_pull_request_checks.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(releases): find a release's PRs on GitHub`

### Task 11: Routes: wiring, detected-PR rules, ReleaseOut

**Files:**
- Modify: `backend/src/release_manager/api/releases.py` (`get_release` queues `pr_detection.detect` when `plan(...)` returns a plan, after the merge-check task), `services/releases.py` (`update_pull_request` refuses detected; `remove_pull_request` dismisses detected; `add_pull_request` deletes a matching dismissal), `api/schemas/releases.py` (`PullRequestOut.source: Literal["manual","detected"]`; `ReleaseOut.pr_detection: PrDetectionOut`), `errors.py` if a new conflict helper is needed
- Regenerate: `openapi.json`, `schema.ts`
- Test: `backend/tests/test_pr_detection_routes.py`

**Interfaces:**
- Produces: `PrDetectionOut(enabled: bool, repos: list[PrDetectionRepoOut], limit_reached: bool)`; `PrDetectionRepoOut(owner: str, repo: str, result: Literal["ok","unknown"] | None, scanned_at: datetime | None, always_check: bool)`. `repos` covers the wanted repos only, in name order. `enabled` is `pr_detection.enabled(...)`.

- [ ] **Step 1: Write the failing tests:** `test_get_release_queues_detection_when_due` (with a fake GitHub, a detected PR appears on the next GET); `test_get_release_no_task_when_disabled` (fake asserts it's never called); `test_patch_detected_pr_refused` (409 `pull_request_detected`); `test_remove_detected_pr_dismisses` (one `release.pull_request_removed` event with `dismissed: true`; the next look doesn't add it back); `test_dismissal_survives_component_round_trip`; `test_manual_add_clears_dismissal` (the POST re-adds it as manual, one `release.pull_request_added` event, no dismissal row left); `test_release_out_pr_detection_shape`; `test_pr_out_source`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backend suite (`test_audit_coverage`, `test_route_auth_gate` included). Expected: PASS. Regenerate the OpenAPI files.
- [ ] **Step 5: Commit** `feat(releases): detected PRs on the release API`

### Task 12: Frontend: detected PRs on the release page; open PR 2

Through impeccable.

**Files:**
- Modify: `frontend/src/releases/ReleasePullRequests.tsx`, `frontend/src/admin/audit/describe.ts` (the two new events, actor "GitHub check")
- Test: `ReleasePage.test.tsx`, `AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `PullRequestOut.source`, `ReleaseOut.pr_detection`, `ReleaseOut.branch`.

- [ ] **Step 1: Write the failing tests:** a detected row's caption reads "example-org · found on GitHub"; in edit mode a detected row has Remove but no Edit, and its confirmation says it won't be added again; one muted line per `unknown` repo, e.g. "Can't check example-org/secrets: GitHub couldn't find it, or the token can't see it."; the limit caption shows when `limit_reached`; the empty state reads "No PRs from branch 2701 yet." when detection is enabled and repos are wanted, and "No PRs yet." otherwise; history reads "Found example-repo #12 on branch 2701" and "Dropped example-repo #12: the release no longer checks example-org/example-repo" under "GitHub check"; after removing a detected PR, focus moves to the next row's Remove, or to Add PR when there's none.
- [ ] **Step 2: Run** the vitest files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** all frontend tests, lint, tsc, the full backend suite, and `e2e/tests/releases.spec.ts`. Expected: all PASS; then check the dev backend.
- [ ] **Step 5: Commit** `feat(web): detected PRs on the release page`; push `feat/pr-detection-2` and open PR 2, "feat: automated PR detection".
