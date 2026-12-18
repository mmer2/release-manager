# Release PR Merge Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each PR on a release shows whether it is merged, read from GitHub with a token an Administrator saves in System Settings.

**Architecture:** A small GitHub client (`urllib`, stdlib) and Fernet token crypto live in `services/github.py`. Settings live in a single-row `github_settings` table, edited through new `/api/v1/system-settings/github…` routes. `GET /api/v1/releases/{version}` answers with stored statuses at once and checks the due PRs in a FastAPI background task, which claims each PR with a conditional update, writes changes with an actor-less audit event, and never touches the release's `row_version`.

**Tech Stack:** FastAPI (sync), SQLAlchemy 2, Alembic, PostgreSQL; `cryptography` (new); React + TypeScript, TanStack Query, Vitest + MSW.

**Spec:** `docs/superpowers/specs/2026-12-18-release-prs-and-merge-check-design.md` (Part 2).

## Global Constraints

- The token is never returned, logged or audited; it travels to GitHub only in `Authorization: Bearer …`. The ciphertext is never returned either.
- Fernet key: HKDF-SHA256 over `SECRET_KEY`, `info=b"release-manager/github-token"`, no salt, 32 bytes, urlsafe-base64.
- GitHub calls: `urllib.request`, 10-second timeout, headers `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: release-manager`. Every response and `HTTPError` is closed (tests run with `-W error`).
- `recheck_minutes`: int, default 2, range 1–60.
- Statuses: `open`, `merged`, `closed`, `unknown`; `null` until first checked. `merged` is final.
- Mapping: `merged: true` → `merged`; `state: "open"` → `open`; closed and not merged → `closed`; 404, or 403 that isn't a rate limit → `unknown`. Rate limit (403/429 with `x-ratelimit-remaining: 0` or a `retry-after` header), 5xx, timeouts and connection errors leave the status untouched and log a warning without the token. 401 → token stopped working.
- Error codes: `token_invalid` 422 "GitHub didn't accept this token."; `github_unavailable` 502 "GitHub couldn't be reached. Try again."; `token_unreadable` 422 "The GitHub token can't be read. Enter it again."
- Audit actions: `github.token_set` `{"login"}`, `github.token_removed` `{}`, `github.settings_updated` `{"recheck_minutes": {"from", "to"}}`, `release.pull_request_status_changed` `{"pull_request": "owner/repo#n", "from", "to"}` with `actor_id=None`. Test writes no audit event.
- Copy: no token "Not set up. PRs show no merge status until a token is added."; hint "A fine-grained token with read-only access to Pull requests on the repos your releases use."; set line "Set by Sam Okafor on 18 Dec · reads as mmer2"; failed "The GitHub token stopped working on 18 Dec. Enter a new one."; unreadable "The GitHub token can't be read. Enter it again."; release page "Merge status isn't updating: the GitHub token needs replacing."; pills "Merged" (success, 12px check before the word), "Open" (neutral), "Closed" (warning), "Can't check" (quiet, `title` "GitHub couldn't find this PR, or the token can't see it."); history actor "GitHub check".
- Placeholders in committed tests/docs: `example-org/example-repo`, `sam.okafor`, tokens like `github_pat_example`.
- `git_branch`: the deployed Part 1 app still maps `release.git_branch`, so this PR only unmaps it; the column is dropped by the next PR after this one is live (expand, then contract).

## Review Focus

1. GitHub is down or rate-limited when a release page loads: the page answers at once with stored statuses, no 500, statuses untouched, a warning logged without the token. Pinned in Task 4.
2. Two people open the same release at once: each due PR is fetched from GitHub once (the claim). Pinned in Task 4.
3. A PR merges while someone has Edit release open: the release's `row_version` and `updated_at` don't move, so their Save still works. Pinned in Task 4.
4. `SECRET_KEY` changes: the settings page says the token can't be read, the release page shows the not-updating line, nothing 500s. Pinned in Tasks 3 and 4.
5. The token appears in no response, log line or audit row, including on GitHub errors. Pinned in Tasks 1 and 3 (`caplog` and response-body asserts).

---

### Task 1: Token crypto and the GitHub client

**Files:**
- Modify: `backend/pyproject.toml` (add `"cryptography"` to dependencies; refresh `uv.lock` with `uv lock` if `uv` is available, otherwise `backend/.venv/Scripts/pip install cryptography` and note it in the ledger)
- Create: `backend/src/release_manager/services/github.py`
- Test: `backend/tests/test_github.py`

**Interfaces:**
- Produces:
  - `encrypt_token(token: str, secret_key: str) -> str` (Fernet token text) and `decrypt_token(ciphertext: str, secret_key: str) -> str | None` (`None` when the key doesn't fit).
  - `PullStatus = Literal["open", "merged", "closed", "unknown"]`; `@dataclass(frozen=True) PullResult(status: PullStatus, merged_at: datetime | None)`.
  - Exceptions `GitHubUnauthorized`, `GitHubUnavailable` (rate limit, 5xx, timeout, connection error). Their messages never contain the token.
  - `class GitHubClient(token: str, base_url: str = "https://api.github.com")`, `__repr__` without the token; `login() -> str` (`GET /user`); `pull_request(owner: str, repo: str, number: int) -> PullResult`.
  - `client_for(token: str) -> GitHubClient`: the one seam tests monkeypatch.

- [ ] **Step 1: Write the failing tests** with a local `HTTPServer` fixture like `fake_resend` in `test_email.py` that serves canned status, headers and JSON per path and records request headers:
  - `test_token_round_trips` and `test_token_from_another_secret_reads_as_none` (`decrypt_token(encrypt_token("github_pat_example", A), B) is None`), and the ciphertext does not contain the token.
  - `test_login_sends_expected_headers`: `Authorization == "Bearer github_pat_example"`, the Accept, version and User-Agent headers above; returns `"sam-okafor"`.
  - `test_pull_request_maps_status` (parametrised): `{"merged": true, "merged_at": "2026-12-18T01:02:03Z", "state": "closed"}` → `PullResult("merged", datetime(2026,12,18,1,2,3,tzinfo=UTC))`; `{"merged": false, "state": "open"}` → `open`; `{"merged": false, "state": "closed"}` → `closed`; 404 → `unknown`; 403 with `x-ratelimit-remaining: 1` → `unknown`.
  - `test_pull_request_transient_raises` (parametrised): 403 with `x-ratelimit-remaining: 0`, 429 with `retry-after: 60`, 500, 503 → `GitHubUnavailable`; a server that never answers (patch the timeout to 0.2s) → `GitHubUnavailable`.
  - `test_unauthorized_raises`: 401 on `/user` and on a pull → `GitHubUnauthorized`; `"github_pat_example" not in str(exc)` and not in `repr(client)`.
- [ ] **Step 2: Run** `backend/.venv/Scripts/pytest.exe -W error tests/test_github.py -q`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `services/github.py`. Use `cryptography.hazmat.primitives.kdf.hkdf.HKDF` and `cryptography.fernet.Fernet`. Close `HTTPError` with `with exc:` as `ResendSender` does. Parse `merged_at` with `datetime.fromisoformat` (accepts `Z` on 3.11+).
- [ ] **Step 4: Run** the tests. Expected: PASS. Then `ruff check`, `ruff format --check`, `mypy src`: clean.
- [ ] **Step 5: Commit** `feat(github): token crypto and pull request client`.

### Task 2: Schema: `github_settings`, PR status columns, `git_branch` unmapped

**Files:**
- Create: `backend/alembic/versions/0016_github_merge_check.py`
- Create: `backend/src/release_manager/models/github_settings.py`; modify `models/__init__.py`, `models/release.py`
- Modify: `backend/tests/test_schema.py`
- Test: `backend/tests/test_release_schema.py` (or `test_schema.py`)

**Interfaces:**
- Produces:
  - `GitHubSettings` model, table `github_settings`: `id` int PK with `ck_github_settings_single_row` (`id = 1`); `token_ciphertext` Text null; `token_login` String(100) null; `token_set_by` FK user RESTRICT null; `token_set_at` timestamptz null; `token_failed_at` timestamptz null; `recheck_minutes` int not null server default 2 with `ck_github_settings_recheck_minutes` (`recheck_minutes BETWEEN 1 AND 60`); `row_version` int not null default 1 (same versioning as other versioned rows: copy how `Release.row_version` is declared). The migration inserts the one row (`id = 1`).
  - `ReleasePullRequest.status` String(16) null with `ck_release_pull_request_status` (`status IN ('open','merged','closed','unknown')`), `status_checked_at` timestamptz null, `merged_at` timestamptz null.
  - `Release.git_branch` removed from the model; the column stays in the database.

- [ ] **Step 1: Write the failing tests:**
  - `test_github_settings_single_row`: after migrating, `select count(*) from github_settings` is 1 with `recheck_minutes == 2`; inserting `id = 2` raises `IntegrityError`; `recheck_minutes = 61` raises `IntegrityError`.
  - `test_pull_request_status_values`: a `ReleasePullRequest` with `status="draft"` raises `IntegrityError` on flush; new rows have `status is None`.
  - `test_orm_metadata_matches_migrations` keeps `diff == []` after filtering exactly one expected entry: the `remove_column` for `("release", "git_branch")`. Comment why: the deployed app still selects it; the next PR drops it and removes this filter.
- [ ] **Step 2: Run** them. Expected: FAIL (no table, no columns).
- [ ] **Step 3: Implement** revision 0016 (`down_revision = "0015"`; downgrade drops the three columns and the table) and the models. Remove `git_branch` from `Release` and its comment.
- [ ] **Step 4: Run** `pytest -W error tests/test_schema.py tests/test_release_schema.py tests/test_releases.py -q`. Expected: PASS (release creation still works: the column's server default fills it).
- [ ] **Step 5: Commit** `feat(releases): github_settings and PR status columns`.

### Task 3: GitHub settings routes

**Files:**
- Create: `backend/src/release_manager/services/github_settings.py`
- Modify: `backend/src/release_manager/api/system_settings.py`, `api/schemas/system_settings.py`, `domain/audit_actions.py`, `errors.py` (only if a 502 error class for `github_unavailable` isn't there: reuse the class `EmailFailed` uses if it is generic)
- Modify: `backend/tests/test_audit_coverage.py`
- Test: `backend/tests/test_github_settings.py`
- Regenerate: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts`

**Interfaces:**
- Consumes: Task 1 (`client_for`, `encrypt_token`, `decrypt_token`, exceptions), Task 2 (`GitHubSettings`).
- Produces:
  - `GitHubSettingsOut {token_set: bool, token_unreadable: bool, token_login: str | None, token_set_by: PersonOut | None (reuse the existing id + display_name person schema), token_set_at, token_failed_at, recheck_minutes: int, row_version: int}`. `token_unreadable` is `token_set and decrypt_token(...) is None`. `SystemSettingsOut` gains `github: GitHubSettingsOut`.
  - `PUT /api/v1/system-settings/github/token {token}` (`token`: str, 1–255, trimmed, no whitespace inside, `extra="forbid"`) → 200 `GitHubSettingsOut`. Calls `client_for(token).login()` first: `GitHubUnauthorized` → 422 `token_invalid` (field `token`); `GitHubUnavailable` → 502 `github_unavailable`. Saves ciphertext, login, set_by, set_at, clears `token_failed_at`, bumps `row_version`, audits `github.token_set {"login": login}`.
  - `DELETE /api/v1/system-settings/github/token` → 204; clears every token column, bumps `row_version`, audits `github.token_removed`; no token set → 204 and no audit event (no-op).
  - `POST /api/v1/system-settings/github/test` → 200 `GitHubSettingsOut`. No token → 422 `no_token` "No GitHub token is set."; unreadable → 422 `token_unreadable`; 401 → records `token_failed_at`, commits, then 422 `token_invalid`; success → refreshes `token_login`, clears `token_failed_at`. No audit event. Doesn't bump `row_version`.
  - `PATCH /api/v1/system-settings/github {recheck_minutes, row_version}` → 200; stale → 409 `stale_row_version`; same value → no audit, no bump; else audits `github.settings_updated`.
  - `services.github_settings.load(db) -> GitHubSettings` and `token_of(row, secret_key) -> str | None` used by Task 4.
  - All four routes use the existing `Admin` dependency (`Permission.MANAGE_SYSTEM`).

- [ ] **Step 1: Write the failing tests** (monkeypatch `github.client_for` with a fake whose `login()` returns `"sam-okafor"` or raises):
  - `test_set_token_validates_saves_and_audits`: response has `token_set`, `token_login == "sam-okafor"`, `token_set_by.display_name`; the DB ciphertext decrypts to the token; one `github.token_set` event whose `changes == {"login": "sam-okafor"}`.
  - `test_token_never_returned_or_logged`: for PUT success, PUT 401, PUT unavailable and GET, `"github_pat_example"` is in no response body, no `caplog` record, and no `audit_event.changes`.
  - `test_set_token_rejected` (parametrised): unauthorized → 422 `token_invalid` with field `token`; unavailable → 502 `github_unavailable`; nothing saved, no audit event.
  - `test_remove_token` and `test_remove_without_token_is_noop`.
  - `test_test_token`: success refreshes login and clears `token_failed_at`, writes no audit event; 401 sets `token_failed_at` and answers 422 `token_invalid`; unavailable → 502 `github_unavailable` with nothing changed; no token → 422 `no_token`.
  - `test_unreadable_token`: save a token, then read settings with another `SECRET_KEY` (override `get_settings_dep` as `test_admin_reads_settings` does) → `token_unreadable is True`; POST test → 422 `token_unreadable`.
  - `test_recheck_minutes`: 5 → 200 and audit `{"recheck_minutes": {"from": 2, "to": 5}}`; 0 and 61 → 422 with field `recheck_minutes`; stale `row_version` → 409; same value → no audit.
  - `test_github_settings_admin_only` (parametrised over non-admin roles, all four routes) → 403.
  - `test_audit_coverage.py`: the three mutating routes join `MUTATING_ROUTES` with their cases; the test route doesn't.
- [ ] **Step 2: Run** `pytest -W error tests/test_github_settings.py tests/test_audit_coverage.py -q`. Expected: FAIL (404s).
- [ ] **Step 3: Implement** the service and routes. Lock the settings row (`with_for_update`) on every write. Log `github token set login=%s` / `removed` / `test failed` at info, never the token.
- [ ] **Step 4: Run** the tests and the route auth gate test. Expected: PASS. Regenerate the OpenAPI files (`release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `npm run -s gen:api`).
- [ ] **Step 5: Commit** `feat(settings): GitHub token and re-check interval`.

### Task 4: Merge checks when a release is viewed

**Files:**
- Create: `backend/src/release_manager/services/pull_request_checks.py`
- Modify: `backend/src/release_manager/api/releases.py` (`get_release`), `api/schemas/releases.py`, `domain/audit_actions.py`
- Test: `backend/tests/test_pull_request_checks.py`
- Regenerate: `openapi.json`, `schema.ts`

**Interfaces:**
- Consumes: Tasks 1–3 (`client_for`, `load`, `token_of`, model columns).
- Produces:
  - `PullRequestOut` gains `status: Literal["open","merged","closed","unknown"] | None` and `merged_at: datetime | None`.
  - `ReleaseOut` gains `merge_check: Literal["off", "on", "stalled"]`: `off` when no token is set (the UI hides pills), `stalled` when `token_failed_at` is set or the token is unreadable, else `on`.
  - `due_pull_request_ids(db, release, settings_row, now) -> list[uuid.UUID]`: not `merged`, and `status_checked_at` null or older than `recheck_minutes`. Empty for read-only releases or when `merge_check != "on"`.
  - `check_pull_requests(sessions_for: SessionFactory, ids: list[uuid.UUID], secret_key: str) -> None`: the background task. Per id, claim with `UPDATE release_pull_request SET status_checked_at = :now WHERE id = :id AND status IS DISTINCT FROM 'merged' AND (status_checked_at IS NULL OR status_checked_at < :due_before) RETURNING …`, commit, then call GitHub. On a changed status write `status`, `merged_at`, and audit `release.pull_request_status_changed` (`actor_id=None`, `release_id` set, `entity_type="release_pull_request"`), commit. `GitHubUnauthorized` → set `token_failed_at`, commit, stop. Unreadable token → same. `GitHubUnavailable` → warning `"pull request check skipped pr=%s: %s"` and continue. Any other exception → `logger.exception`, never raised (no caller).
  - `get_release` gains `BackgroundTasks`, `SessionFactory` and settings dependencies and adds the task only when ids are due.

- [ ] **Step 1: Write the failing tests** (fake client via `github.client_for`, counting calls; Starlette's `TestClient` runs background tasks before returning):
  - `test_view_checks_due_prs_and_records_status`: a token set, two PRs (one fake-merged, one open) → after one GET the DB has `merged` (with `merged_at`) and `open`; one `release.pull_request_status_changed` per change with `actor_user_id is None` and `changes == {"pull_request": "example-org/core#1", "from": None, "to": "merged"}`; the second GET's body shows them.
  - `test_not_due_not_checked`: a second GET within `recheck_minutes` makes no GitHub calls; after `time_machine` moves past it, the open PR is checked again and the merged one never is.
  - `test_claim_prevents_double_fetch`: call `check_pull_requests` twice for the same ids → one GitHub call per PR.
  - `test_check_leaves_release_version_alone`: `row_version` and `updated_at` unchanged after a status change.
  - `test_github_unavailable_keeps_status`: fake raises `GitHubUnavailable` → GET is 200, status unchanged, a warning in `caplog`, no token in any record.
  - `test_unauthorized_stalls_checks`: fake raises `GitHubUnauthorized` → `token_failed_at` set, `merge_check == "stalled"` on the next GET, no further calls; pills keep last-known status.
  - `test_unreadable_token_stalls`: token saved under another `SECRET_KEY` → `merge_check == "stalled"`, no calls, GET 200.
  - `test_no_checks` (parametrised): no token (`merge_check == "off"`), completed release, cancelled release → no calls.
  - `test_unknown_status`: fake returns `unknown` → stored `unknown`.
- [ ] **Step 2: Run** `pytest -W error tests/test_pull_request_checks.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** the service and wire `get_release`. The claim's `due_before` is `now - timedelta(minutes=recheck_minutes)` from the clock module the app already uses.
- [ ] **Step 4: Run** the new tests, then the full backend suite with `-W error`, ruff, format and mypy. Expected: all pass. Regenerate the OpenAPI files.
- [ ] **Step 5: Commit** `feat(releases): check PR merge status when a release is viewed`.

### Task 5: GitHub section on System Settings

**Files:**
- Modify: `frontend/src/admin/settings/api.ts`, `SystemSettingsPage.tsx`, `SystemSettingsPage.test.tsx`, `frontend/src/app/base.css` (only if the section needs styles the page lacks)
- Modify: `frontend/src/admin/audit/describe.ts`, `AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: Task 3 routes and `GitHubSettingsOut`.
- Produces: hooks `useSetGitHubToken`, `useRemoveGitHubToken`, `useTestGitHubToken`, `useUpdateGitHubSettings`, each invalidating `["system-settings"]`.

UI work goes through the impeccable skill (narrow refinement on the incumbent settings page).

- [ ] **Step 1: Write the failing tests** (MSW):
  - "shows a set token": the "GitHub" heading; "Set by Sam Okafor on 18 Dec · reads as sam-okafor"; buttons Test, Replace, Remove; "Re-check PRs every" field showing 2.
  - "sets up a token": with no token, "Not set up. PRs show no merge status until a token is added.", a password field labelled "Token" with the scope hint, Save sends `{token}`; the server's `token_invalid` message shows under the field and focus lands there.
  - "shows a token that stopped working" (`token_failed_at`) and "shows an unreadable token", each with its copy and the password field to enter a new one.
  - "tests the token": success notice "GitHub reads this token as sam-okafor."; failure shows the server's message.
  - "removes the token" through the shared remove confirmation ("Remove the GitHub token? PRs stop showing merge status."), focus on Keep.
  - "saves the interval": sends `{recheck_minutes: 5, row_version}`; 0 is refused by the server message under the field.
  - `AuditLogPage.test.tsx`: `github.token_set` → "GitHub token set (reads as sam-okafor)"; `github.token_removed` → "GitHub token removed"; `github.settings_updated` → "PR re-check interval changed from 2 to 5 minutes". None show a token.
- [ ] **Step 2: Run** `npx vitest run src/admin`. Expected: FAIL.
- [ ] **Step 3: Implement** the section under Email, per the spec's sketch, and the three `describe.ts` cases.
- [ ] **Step 4: Run** the frontend suite, typecheck, lint, prettier, build: all clean. Look at the page at 1280px and 1024px with a token, without one and with a failed one; fix what the look shows.
- [ ] **Step 5: Commit** `feat(web): GitHub section on System Settings`.

### Task 6: Merge status on the release page, and docs

**Files:**
- Modify: `frontend/src/releases/ReleasePullRequests.tsx`, `ReleasePage.test.tsx`, `frontend/src/app/base.css`, `frontend/src/admin/audit/describe.ts`, `EventTable.tsx`, `AuditLogPage.test.tsx`, `DESIGN.md`

**Interfaces:**
- Consumes: Task 4 (`status`, `merged_at`, `merge_check`).

UI work goes through the impeccable skill.

- [ ] **Step 1: Write the failing tests:**
  - "shows each PR's merge status": with `merge_check: "on"`, rows show pills "Merged", "Open", "Closed", "Can't check"; the Merged pill holds the check svg (`aria-hidden`); "Can't check" has the `title` above; a PR with `status: null` shows no pill.
  - "hides merge status without a token": `merge_check: "off"` → no pills.
  - "says when merge status isn't updating": `merge_check: "stalled"` → last-known pills plus "Merge status isn't updating: the GitHub token needs replacing." under the list.
  - History/audit: `release.pull_request_status_changed` with no actor reads "Litmos_Core #11057 merged"-style sentences (use `example-org/core#1` → "core #1 merged", "core #1 is open", "core #1 closed without merging", "core #1 can't be checked") and the actor cell reads "GitHub check"; other actor-less events keep "system".
- [ ] **Step 2: Run** `npx vitest run src/releases src/admin/audit`. Expected: FAIL.
- [ ] **Step 3: Implement** the pill in the row's actions column at rest (before Edit/Remove in edit mode), reusing `StatusPill` and the 12px check from `DestinationProgress` (export it as a shared mark rather than copying it). Update DESIGN.md: the PR row's pill, the stalled line, the GitHub settings section, and the "GitHub check" actor.
- [ ] **Step 4: Run** the frontend suite, typecheck, lint, prettier, build. Look at the release page at 1280px and 1024px with four PRs in the four statuses, at rest and in edit mode, and stalled. Run `bash scripts/e2e.sh` (no GitHub token in e2e, so PR rows show no pill: expected 10 passed) and check `localhost:8000/readyz`.
- [ ] **Step 5: Commit** `feat(web): merge status on release PRs` and `docs(design): merge status and GitHub settings`.

## Before the PR

- PR body: Part 2 adds a `cryptography` dependency; set up by saving a fine-grained token (read-only Pull requests) in Admin › System Settings; `release.git_branch` is unmapped and gets dropped by the next PR (with the read-only count of non-empty values first).
