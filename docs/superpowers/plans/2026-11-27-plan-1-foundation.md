# Release Manager — Plan 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployable app with username/password sign-in, the four roles, Admin user management, an append-only audit trail with a viewer, a React shell, one container image, CI, and a first E2E test.

**Architecture:** FastAPI modular monolith (`api` → `services` → `models`) on synchronous SQLAlchemy 2.0 + PostgreSQL. It serves `/api/v1` and the built React SPA from one origin. Sessions are server-side cookie sessions with a CSRF header. Every write goes through services that write an audit event in the same transaction.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, pydantic-settings, SQLAlchemy 2.0, psycopg 3, Alembic, pwdlib[argon2], uv, Ruff, mypy, pytest, time-machine · React + TypeScript (strict) + Vite, React Router, TanStack Query, openapi-typescript, Vitest, React Testing Library, MSW, ESLint, Prettier · Playwright · Docker / Compose · GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md`. Product context: `PRODUCT.md`.

**Sequence:** Plan 1 (this) → Plan 2 Release domain backend → Plan 3 Release UI (design pass first). Work on branch `feature/foundation` off `main`, in place with no worktree.

## Global Constraints

- PostgreSQL 16+. All timestamps are `timestamptz`, written from `release_manager.clock.utcnow()`, never typed by users.
- All configuration comes from environment variables via `Settings`: `DATABASE_URL`, `SECRET_KEY`, `ALLOWED_HOSTS`, `SECURE_COOKIES`, `LOG_LEVEL`, `FORWARDED_ALLOW_IPS`, `STATIC_DIR`. Secrets only come from the environment; `.env` is gitignored.
- Routes: API under `/api/v1`. Health checks at `/healthz` (process up) and `/readyz` (database reachable).
- Error body for every non-2xx API response: `{"error": {"code": str, "message": str, "fields"?: [{"field": str, "message": str}]}}`.
- Roles are fixed in code: `admin`, `release_admin`, `contributor`, `reader`, one per user.
- Passwords: Argon2id, length 12–128 characters, rejected if in the bundled common-password list or equal to the username. No composition rules.
- Session cookie `rm_session`: `HttpOnly; SameSite=Lax; Path=/`, with `Secure` when `SECURE_COOKIES=true`. Expires after 12 h idle and 7 days absolute. Rotated at sign-in and when the password changes.
- CSRF: `X-CSRF-Token` header required on every authenticated non-GET request. Non-GET requests must be `Content-Type: application/json`, otherwise 415.
- Lockout: 5 consecutive failures lock the account for 15 min. Per-IP sign-in limit: 20 attempts per 5 min, then 429. The failure message is always `Invalid username or password.`
- Audit: written in the same transaction as the change. A Postgres trigger rejects `UPDATE`/`DELETE` on `audit_event`. `changes` never contains passwords, hashes or tokens.
- Mutating route handlers call `db.commit()` themselves before returning, so a commit failure becomes a 500 and never a 200 with a lost write. Services only `flush()`.
- Text limits: username 3–64 characters matching `^[a-z0-9._-]+$` after lower-casing; display name 1–100.
- Sample and seed data are made up. Nothing from the real release workbook goes in the repo.
- Commits use `type(scope): summary` with no co-author lines. Line endings are LF, enforced by `.gitattributes`.

## Review Focus

1. **Username case:** `Alice` and `alice` are the same account for creation and sign-in. Tests: Task 7 `test_login_is_case_insensitive`, Task 9 `test_create_user_duplicate_username_case_insensitive`.
2. **Locking everyone out:** an Admin demoting or deactivating the last active Admin, including themselves, gets 409 `last_admin`. Test: Task 9 `test_cannot_remove_last_active_admin`.
3. **Expiry at the boundaries:** a session just past 12 h idle or 7 days absolute is rejected, and background refresh doesn't extend idle time. Tests: Task 7 with time-machine.
4. **Form-post CSRF:** a cross-site HTML form POST (`application/x-www-form-urlencoded`, no CSRF header) to any mutating route is rejected. Test: Task 8 `test_non_json_post_rejected_415`.
5. **SPA deep links:** refreshing `/admin/users` serves `index.html`, but `/api/v1/nope` returns the JSON 404 error body, never HTML. Test: Task 14 `test_spa_fallback_and_api_404`.

---

## File structure

```
.gitattributes .gitignore .editorconfig .env.example README.md compose.yaml compose.e2e.yaml
scripts/e2e.sh
docker/Dockerfile
.github/workflows/ci.yml  .github/dependabot.yml
backend/
  pyproject.toml  alembic.ini
  alembic/env.py  alembic/versions/0001_foundation.py
  src/release_manager/
    __init__.py  __main__.py  cli.py            # create-admin, migrate, export-openapi, serve
    config.py  clock.py  logging_setup.py  db.py  errors.py
    app.py                                       # create_app(); middleware; static SPA
    middleware.py                                # request id, security headers, content-type guard
    domain/roles.py  domain/audit_actions.py
    models/__init__.py  models/base.py  models/user.py  models/session.py  models/audit.py
    services/passwords.py  services/audit.py  services/sessions.py  services/auth.py
    services/rate_limit.py  services/users.py
    api/deps.py  api/health.py  api/auth.py  api/users.py  api/audit.py  api/schemas/*.py
    data/common_passwords.txt
  tests/conftest.py  tests/factories.py  tests/test_*.py
frontend/
  package.json vite.config.ts tsconfig.json eslint.config.js .prettierrc index.html
  src/main.tsx  src/app/{App.tsx,Layout.tsx}
  src/api/{client.ts,schema.ts,openapi.json}
  src/auth/{useSession.ts,RequireAuth.tsx,LoginPage.tsx,ChangePasswordPage.tsx}
  src/admin/users/{UsersPage.tsx,CreateUserForm.tsx,EditUserForm.tsx}
  src/admin/audit/AuditLogPage.tsx
  src/test/{server.ts,render.tsx,setup.ts}
e2e/ package.json playwright.config.ts tests/foundation.spec.ts
```

**UI work uses the `impeccable` skill [decided by user].** Before Task 12, the controller runs an Impeccable design pass with the user (Task 11.5) to set the visual direction for the app shell, sign-in and admin screens, and records it in `DESIGN.md`.
- Tasks 12 and 13 implementers must load `impeccable` (run `impeccable context --target <file>`, read `reference/craft-floor.md` before editing UI), follow `DESIGN.md`, and verify with `impeccable shot` at 1280px and 1024px.
- Plan 3 extends the same `DESIGN.md` to the release and runbook screens. Do not invent a visual system outside that pass.

---

### Task 1: Repository hygiene and backend skeleton

**Files:**
- Create: `.gitattributes` (`* text=auto eol=lf`, plus `*.png binary`), `.gitignore` (Python, Node, `.env`, `dist/`, `.venv/`, `playwright-report/`, `test-results/`), `.editorconfig`
- Create: `backend/pyproject.toml`
  - uv project `release-manager`, `requires-python = ">=3.12"`, src layout.
  - Script entry `release-manager = "release_manager.cli:main"`.
  - Dependencies: `fastapi`, `uvicorn[standard]`, `pydantic-settings`, `sqlalchemy>=2.0`, `psycopg[binary]>=3.2`, `alembic`, `pwdlib[argon2]`.
  - Dev dependencies: `pytest`, `httpx`, `ruff`, `mypy`, `time-machine`, `pip-audit`.
  - Ruff: line length 100. mypy: `strict = true` for `release_manager.services.*` and `release_manager.domain.*`.
- Create: `backend/src/release_manager/{__init__.py,config.py,clock.py,logging_setup.py,middleware.py,app.py,api/health.py,errors.py}`
- Test: `backend/tests/test_app_basics.py`

**Interfaces:**
- Produces:
  - `Settings(BaseSettings)` with fields:
    - `database_url: str`, `secret_key: SecretStr` (min length 32)
    - `allowed_hosts: list[str] = ["localhost", "127.0.0.1", "testserver"]`
    - `secure_cookies: bool = True`, `log_level: str = "INFO"`
    - `forwarded_allow_ips: str = "127.0.0.1"`, `static_dir: Path | None = None`
    - `session_idle: timedelta = 12h`, `session_absolute: timedelta = 7d`
  - `get_settings() -> Settings` (lru_cache).
  - `clock.utcnow() -> datetime` (aware, UTC).
  - `create_app(settings: Settings | None = None) -> FastAPI`.
  - `errors.py`:
    - `class DomainError(Exception)` with `code: str`, `message: str`, `status: int`;
    - subclasses `NotFound(404)`, `PermissionDenied(403, "forbidden")`, `Conflict(409)`, `ValidationFailed(422)` (with `fields`), `AuthenticationRequired(401, "unauthenticated")`, `UnsupportedMediaType(415)`, `TooManyRequests(429)`;
    - `install_error_handlers(app)`, which also maps `RequestValidationError` and `HTTPException` to the error body.
  - Request id: `logging_setup.request_id_var: ContextVar[str]`. The value comes from the incoming `X-Request-ID` if it matches `^[A-Za-z0-9-]{1,64}$`, otherwise `uuid4().hex`. It is echoed in the response `X-Request-ID`.

- [ ] **Step 1: Write failing tests**
  - `test_healthz_ok`: `GET /healthz` returns 200 with `{"status": "ok"}`.
  - `test_security_headers_present`: the response has:
    - `Content-Security-Policy == "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"`;
    - `X-Content-Type-Options == "nosniff"`, `Referrer-Policy == "same-origin"`;
    - `Strict-Transport-Security == "max-age=31536000"` only when `secure_cookies=True`.
  - `test_request_id_echoed_and_generated`: a supplied valid id is echoed; an invalid one (`"bad id!"`) is replaced by a 32-character hex value.
  - `test_unknown_api_route_error_body`: `GET /api/v1/nope` returns 404 and `{"error": {"code": "not_found", ...}}`.
  - `test_untrusted_host_rejected`: `Host: evil.example` returns 400.
- [ ] **Step 2: Run** `cd backend && uv run pytest tests/test_app_basics.py -v`. Expected: FAIL, import errors.
- [ ] **Step 3: Implement the skeleton.**
  - JSON log formatter on stdlib `logging`: one JSON object per line with `ts`, `level`, `logger`, `msg`, `request_id`.
  - Middleware order, outermost first: TrustedHost → request id → security headers.
- [ ] **Step 4: Run** the tests. Expected: PASS. Also `uv run ruff check . && uv run ruff format --check . && uv run mypy src` exits 0.
- [ ] **Step 5: Commit** `chore(repo): scaffold backend app with health and security headers`

### Task 2: Database, migrations and test harness

**Files:**
- Create: `compose.yaml` with service `db` (postgres:16-alpine, user/password/db `rm`/`rm`/`release_manager`, port 5432, healthcheck `pg_isready`, `mem_limit: 256m`, named volume). It also runs an init script creating `release_manager_test`, mounted from `docker/initdb/01-test-db.sql`.
- Create: `backend/src/release_manager/db.py`, `models/base.py`, `alembic.ini`, `alembic/env.py`, `api/health.py` (add `/readyz`), `backend/tests/conftest.py`
- Test: `backend/tests/test_readyz.py`

**Interfaces:**
- Produces:
  - `models.base.Base(DeclarativeBase)` with naming convention `ix_%(column_0_label)s`, `uq_%(table_name)s_%(column_0_name)s`, `fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s`, `pk_%(table_name)s`.
  - `db.get_engine(settings) -> Engine` (`pool_pre_ping=True`).
  - `db.get_db() -> Iterator[Session]`, a FastAPI dependency that closes the session; an uncommitted transaction rolls back.
  - Alembic reads `DATABASE_URL` from `Settings`.
  - Test fixtures in `conftest.py`:
    - `settings` (with `TEST_DATABASE_URL`, default `postgresql+psycopg://rm:rm@localhost:5432/release_manager_test`, `secure_cookies=False`, a fixed 32+ character secret);
    - `migrated_engine` (session scope, runs `alembic upgrade head` once);
    - `db_session` (per test: outer connection transaction plus `Session(bind=conn, join_transaction_mode="create_savepoint")`, rolled back after the test);
    - `client` (`TestClient(create_app(settings))` with `get_db` overridden to yield `db_session`).

- [ ] **Step 1: Write failing tests.** `test_readyz_ok_with_db` expects 200 with `{"status": "ready"}`. `test_readyz_503_when_db_unreachable` overrides the engine to `postgresql+psycopg://rm:rm@127.0.0.1:1/x` and expects 503 with `{"error": {"code": "db_unavailable", ...}}`.
- [ ] **Step 2: Run** `docker compose up -d db && cd backend && uv run pytest tests/test_readyz.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement.** `/readyz` runs `SELECT 1` with a 2-second connect timeout.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): add Postgres, Alembic and transactional test harness`

### Task 3: Roles and permissions

**Files:**
- Create: `backend/src/release_manager/domain/roles.py`
- Test: `backend/tests/test_roles.py`

**Interfaces:**
- Produces:
  - `class Role(StrEnum)`: `ADMIN="admin"`, `RELEASE_ADMIN="release_admin"`, `CONTRIBUTOR="contributor"`, `READER="reader"`.
  - `class Permission(StrEnum)`: `MANAGE_USERS`, `MANAGE_CATALOGUE`, `MANAGE_RELEASES`, `REOPEN_RELEASES`, `ADD_RELEASE_COMPONENTS`, `EDIT_ANY_RELEASE_COMPONENT`, `UPDATE_STEPS`, `VIEW`. Values are lower snake case.
  - `ROLE_PERMISSIONS: Mapping[Role, frozenset[Permission]]`.
  - `has_permission(role: Role, perm: Permission) -> bool`.
  - Plan 2 uses `MANAGE_CATALOGUE` (components, destinations, template), `MANAGE_RELEASES`, `REOPEN_RELEASES`, `ADD_RELEASE_COMPONENTS`, `EDIT_ANY_RELEASE_COMPONENT` and `UPDATE_STEPS`. "Edit or remove a component entry you added" is an ownership rule checked in Plan 2, not a permission.

- [ ] **Step 1: Write the failing test.** `test_permission_matrix` is parametrised over all 4×8 pairs against this table, copied from spec §2:

| Permission | admin | release_admin | contributor | reader |
|---|---|---|---|---|
| manage_users | ✓ | | | |
| manage_catalogue | ✓ | | | |
| manage_releases | ✓ | ✓ | | |
| reopen_releases | ✓ | | | |
| add_release_components | ✓ | ✓ | ✓ | |
| edit_any_release_component | ✓ | ✓ | | |
| update_steps | ✓ | ✓ | ✓ | |
| view | ✓ | ✓ | ✓ | ✓ |

- [ ] **Step 2: Run** `uv run pytest tests/test_roles.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** `roles.py`.
- [ ] **Step 4: Run** the test. Expected: PASS (32 cases).
- [ ] **Step 5: Commit** `feat(auth): define fixed roles and permission matrix`

### Task 4: Foundation schema and append-only audit table

**Files:**
- Create: `models/user.py`, `models/session.py`, `models/audit.py`, `models/__init__.py`, `alembic/versions/0001_foundation.py`
- Test: `backend/tests/test_schema.py`

**Interfaces:**
- Produces ORM models:
  - `User`:
    - `id: UUID` (pk, default uuid4), `username: str` (stored lower-case, unique), `display_name: str`;
    - `role: Role` (`String(32)` + check constraint on the four values), `password_hash: str`;
    - `must_change_password: bool`, `is_active: bool`, `failed_login_count: int = 0`, `locked_until: datetime | None`;
    - `created_at`, `updated_at`, `row_version: int` (starts at 1, incremented by the service on every update).
  - `UserSession` (table `user_session`):
    - `id: UUID`, `token_hash: bytes` (unique, SHA-256 of the raw token), `user_id` (FK, cascade none);
    - `created_at`, `last_seen_at`, `expires_at` (absolute), `revoked_at: datetime | None`.
  - `AuditEvent`:
    - `id: int` (bigint identity), `occurred_at`, `actor_user_id: UUID | None` (FK user);
    - `action: str(64)`, `entity_type: str(32)`, `entity_id: str(64) | None`;
    - `release_id: UUID | None` (no FK yet; Plan 2 adds it), `changes: dict | None` (JSONB);
    - `ip: str(45) | None`, `request_id: str(64) | None`.
  - Indexes: `audit_event(release_id, occurred_at)`, `audit_event(actor_user_id, occurred_at)`, `audit_event(occurred_at)`, `user_session(user_id)`.
  - Migration `0001_foundation` also creates the plpgsql function `audit_event_append_only()`, which runs `RAISE EXCEPTION 'audit_event is append-only'`, and the trigger `trg_audit_event_append_only BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW`. The downgrade drops everything.

- [ ] **Step 1: Write failing tests.**
  - `test_audit_event_update_rejected` and `test_audit_event_delete_rejected`: insert a row, then a raw `UPDATE`/`DELETE` raises `sqlalchemy.exc.InternalError` (or `DBAPIError`) whose message contains `append-only`.
  - `test_username_unique`: inserting two users `bob` raises `IntegrityError`.
- [ ] **Step 2: Run** `uv run pytest tests/test_schema.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** the models and migration. Check that `uv run alembic upgrade head && uv run alembic downgrade base && uv run alembic upgrade head` succeeds against the dev database.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): add user, session and append-only audit schema`

### Task 5: Audit service

**Files:**
- Create: `domain/audit_actions.py`, `services/audit.py`
- Test: `backend/tests/test_audit_service.py`

**Interfaces:**
- Consumes: `AuditEvent`, `request_id_var`.
- Produces:
  - `audit_actions` constants (`Final[str]`):
    - `AUTH_LOGIN_SUCCEEDED="auth.login_succeeded"`, `AUTH_LOGIN_FAILED="auth.login_failed"`, `AUTH_LOCKED_OUT="auth.locked_out"`, `AUTH_LOGOUT="auth.logout"`, `AUTH_PASSWORD_CHANGED="auth.password_changed"`;
    - `USER_CREATED="user.created"`, `USER_UPDATED="user.updated"`, `USER_PASSWORD_RESET="user.password_reset"`.
  - `client_ip_var: ContextVar[str | None]`, set by middleware from `request.client.host`.
  - `audit.record(db: Session, *, actor_id: UUID | None, action: str, entity_type: str, entity_id: str | None = None, changes: dict[str, Any] | None = None, release_id: UUID | None = None) -> AuditEvent`. It adds and flushes, never commits, and redacts keys.
  - `audit.REDACTED_KEYS = frozenset({"password", "password_hash", "temporary_password", "new_password", "current_password", "token", "token_hash", "csrf_token"})`. Redaction is recursive.
  - `audit.diff(before: Mapping[str, Any], after: Mapping[str, Any]) -> dict[str, dict[str, Any]]` returns `{field: {"from": a, "to": b}}` for changed fields only. Values are JSON-serialised: UUIDs and datetimes as ISO strings, enums as values.

- [ ] **Step 1: Write failing tests.**
  - `test_record_captures_request_context`: with `request_id_var="abc"` and `client_ip_var="10.0.0.1"`, the row has those values and an aware `occurred_at`.
  - `test_record_redacts_secrets`: `changes={"password": "x", "nested": {"token": "y"}, "role": "reader"}` is stored as `{"password": "[redacted]", "nested": {"token": "[redacted]"}, "role": "reader"}`.
  - `test_diff_only_changed`: `diff({"a": 1, "b": 2}, {"a": 1, "b": 3})` equals `{"b": {"from": 2, "to": 3}}`.
  - `test_record_does_not_commit`: after `record()` then `db.rollback()`, the row count is 0.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(audit): add transactional audit service with redaction`

### Task 6: Password service

**Files:**
- Create: `services/passwords.py`, `data/common_passwords.txt`
  - The common-password list is the SecLists `10k-most-common.txt` (MIT licence), lower-cased, one per line, with a licence header comment line starting with `#`.
  - Include it as package data in `pyproject.toml`.
- Test: `backend/tests/test_passwords.py`

**Interfaces:**
- Produces:
  - `hash_password(plain: str) -> str` (pwdlib Argon2 defaults).
  - `verify_password(plain: str, hashed: str) -> bool`.
  - `validate_new_password(plain: str, *, username: str) -> None`, which raises `ValidationFailed(code="weak_password", fields=[{"field": "password", "message": ...}])` with these messages:
    - `"Use at least 12 characters."`
    - `"Use at most 128 characters."`
    - `"This password is too common. Choose another."` (case-insensitive list match)
    - `"Password must not match the username."`
  - `DUMMY_HASH: str`, computed once at import, used to equalise timing for unknown usernames.

- [ ] **Step 1: Write failing tests.**
  - `test_hash_roundtrip`.
  - `test_rejects_short` (11 characters).
  - `test_rejects_long` (129 characters).
  - `test_rejects_common` (`"Password1234"`, after confirming it's in the list; otherwise pick a 12+ character list entry in the test).
  - `test_rejects_username_match` (case-insensitive).
  - `test_whitespace_and_unicode_preserved`: `"  correct horse ☃  "` validates, and `verify_password` accepts exactly that string but rejects its `.strip()`ped version. Length counts characters, not bytes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Load the list into a `frozenset` lazily on first use. Never trim or normalise input.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): add Argon2 password hashing and policy`

### Task 7: Sessions, sign-in, sign-out, `me`, and lockout

**Files:**
- Create: `services/sessions.py`, `services/rate_limit.py`, `services/auth.py`, `api/deps.py`, `api/auth.py`, `api/schemas/auth.py`, `backend/tests/factories.py`
- Test: `backend/tests/test_auth.py`

**Interfaces:**
- Consumes: `User`, `UserSession`, `passwords.*`, `audit.record`, `Settings`, `clock.utcnow`.
- Produces:
  - `sessions.create(db, user: User, settings) -> str` returns the raw token (`secrets.token_urlsafe(32)`) and stores only `sha256(token)`.
  - `sessions.resolve(db, raw_token: str, settings, *, touch: bool) -> UserSession | None`. It returns None if revoked, if `now >= expires_at`, if `now - last_seen_at >= session_idle`, or if the user is inactive. When `touch=True` it sets `last_seen_at=now`.
  - `sessions.revoke_all(db, user_id: UUID, *, except_id: UUID | None = None) -> int`.
  - `sessions.csrf_token(raw_token: str, settings) -> str`: `hmac.new(secret_key, raw_token.encode(), sha256).hexdigest()`.
  - `rate_limit.SlidingWindowLimiter(max_hits: int, window: timedelta)` with `.hit(key: str) -> bool` (False when over the limit). One process-wide instance has `max_hits=20, window=5min`; tests reset it.
  - `auth.login(db, username: str, password: str, settings) -> tuple[User, str]`, which raises `AuthenticationFailed` (401, code `invalid_credentials`, message `Invalid username or password.`). Rules:
    - The username is lower-cased before lookup.
    - An unknown user verifies against `DUMMY_HASH`, then fails. Audit `auth.login_failed` with `actor_id=None` and `changes={"username": <given>}`.
    - A locked user (`locked_until > now`) fails without verification. Audit `auth.login_failed` with `changes={"reason": "locked"}`.
    - A wrong password increments `failed_login_count`. When it reaches 5, set `locked_until = now + 15min` and audit **also** `auth.locked_out`.
    - Success resets the counter and `locked_until`, rotates by creating a new session, and audits `auth.login_succeeded`.
    - An inactive user fails like an unknown one.
  - `deps.current_session(request, db, settings) -> tuple[User, UserSession]`:
    - It reads the cookie `rm_session` and raises `AuthenticationRequired` if missing or invalid.
    - `touch = request.headers.get("X-Background-Refresh") != "1"`.
  - `deps.current_user(...) -> User`. It raises `PermissionDenied(code="password_change_required")` while `must_change_password`, except on routes declared with `deps.allow_password_change_pending`.
  - `deps.require(perm: Permission) -> Callable[..., User]`, a dependency factory.
  - Routes, in `api/auth.py`:
    - `POST /api/v1/auth/login` with `{"username", "password"}`. Responds 200 `MeResponse` and sets the cookie. The handler commits even when it raises, so failure audit rows persist. Rate limited per client IP, 429 code `rate_limited`.
    - `POST /api/v1/auth/logout` responds 204, revokes the session, clears the cookie, and audits `auth.logout`.
    - `GET /api/v1/auth/me` returns `MeResponse` with `{"id", "username", "display_name", "role", "permissions": list[str], "must_change_password": bool, "csrf_token": str}`. It is allowed while a password change is pending.
  - `tests/factories.py`: `make_user(db, *, username="alice", role=Role.ADMIN, password="correct-horse-battery", must_change_password=False, is_active=True) -> User` and `login(client, username, password) -> str` (returns the CSRF token).

- [ ] **Step 1: Write failing tests.**
  - `test_login_success_sets_cookie_and_audits`: the `rm_session` cookie is HttpOnly and SameSite=Lax; the response has no `Secure` when `secure_cookies=False`; one `auth.login_succeeded` row.
  - `test_login_is_case_insensitive`: user `alice`, logging in as `ALICE`, gets 200.
  - `test_login_wrong_password_generic_message`: wrong password and unknown user both give 401 with the identical body `Invalid username or password.`
  - `test_lockout_after_five_failures`: five failures, then the correct password gives 401. There is one `auth.locked_out` row. With time-machine at +15 min +1 s, the correct password gives 200.
  - `test_failed_login_audit_persists`: the `auth.login_failed` row exists after the 401 response.
  - `test_rate_limit_per_ip`: the 21st attempt within 5 min gives 429 with code `rate_limited`.
  - `test_me_requires_session`: 401 with code `unauthenticated`.
  - `test_me_returns_permissions_and_csrf`: an admin gets all 8 permissions and a 64-character hex CSRF token.
  - `test_session_idle_expiry`: at +12 h after the last request, `me` gives 401. At +11 h 59 m it gives 200.
  - `test_session_absolute_expiry`: touching every 6 h, `me` gives 401 at +7 days.
  - `test_background_refresh_does_not_extend_idle`: send `X-Background-Refresh: 1` at +6 h, then at +12 h 1 m `me` gives 401.
  - `test_logout_revokes`: after logout, the old cookie on `me` gives 401, and there is one `auth.logout` row.
  - `test_inactive_user_cannot_login`: 401, generic message.
- [ ] **Step 2: Run** `uv run pytest tests/test_auth.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement.** Cookie `max_age` = `session_absolute` seconds.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): add server-side sessions, sign-in, lockout and rate limit`

### Task 8: CSRF, content-type guard, and password change

**Files:**
- Modify: `middleware.py` (content-type guard), `api/deps.py` (CSRF check), `api/auth.py`
- Test: `backend/tests/test_csrf_and_password_change.py`

**Interfaces:**
- Produces:
  - Middleware: for `POST/PUT/PATCH/DELETE` under `/api/`, if the request has a body and its media type isn't `application/json`, return 415 with code `unsupported_media_type`.
  - `deps.verify_csrf(request, raw_token)` runs inside `current_session` for non-GET methods: `hmac.compare_digest(header, csrf_token(raw))`, otherwise 403 with code `csrf_failed`. `login` is exempt because it has no session yet.
  - `POST /api/v1/auth/change-password` with `{"current_password", "new_password"}` responds 200 `MeResponse` and sets a new cookie. Steps:
    - verify the current password (401 code `invalid_credentials` on mismatch);
    - `validate_new_password`, set the hash, set `must_change_password=False`;
    - revoke **all** sessions and create a new one;
    - audit `auth.password_changed`.
    It is allowed while a password change is pending.

- [ ] **Step 1: Write failing tests.**
  - `test_mutation_without_csrf_403`: logout without the header gives 403 with code `csrf_failed`.
  - `test_mutation_with_wrong_csrf_403`.
  - `test_non_json_post_rejected_415`: a form-encoded POST to `/api/v1/auth/logout` with the session cookie gives 415.
  - `test_change_password_rotates_session`: the old cookie then gives 401; the new cookie works; there is one `auth.password_changed` row; the row's `changes` holds no password values.
  - `test_change_password_weak_rejected_422`: code `weak_password`, with `fields[0].field == "new_password"`.
  - `test_pending_change_blocks_other_routes`: a user with `must_change_password=True` gets 200 from `me` and 403 with code `password_change_required` from `GET /api/v1/audit-events`. Add this test in Task 10 if the route doesn't exist yet.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): enforce CSRF and JSON bodies; add password change`

### Task 9: User administration

**Files:**
- Create: `services/users.py`, `api/users.py`, `api/schemas/users.py`
- Test: `backend/tests/test_users.py`

**Interfaces:**
- Consumes: `deps.require(Permission.MANAGE_USERS)`, `audit.record`, `audit.diff`, `sessions.revoke_all`, `passwords.*`.
- Produces:
  - `users.create(db, actor: User, *, username, display_name, role: Role, temporary_password) -> User`. It sets `must_change_password=True`, audits `user.created` with `changes={"username", "display_name", "role"}`, and raises `Conflict(code="username_taken")` if the username exists after lower-casing.
  - `users.update(db, actor, user_id, *, row_version: int, display_name=None, role=None, is_active=None) -> User`:
    - It raises `Conflict(code="stale_row_version")` on a mismatch, and increments `row_version`.
    - Deactivating revokes all of the user's sessions.
    - It raises `Conflict(code="last_admin", message="At least one active Administrator is required.")` if the change would leave zero active admins.
    - It audits one `user.updated` event with `changes=diff(...)`.
    - With no effective change it returns 200 without an audit row.
  - `users.reset_password(db, actor, user_id, *, temporary_password) -> User`. It validates the password, sets `must_change_password=True`, revokes all sessions, and audits `user.password_reset`.
  - `users.list_users(db) -> list[User]`, ordered by `username`.
  - Routes (all `MANAGE_USERS`):
    - `GET /api/v1/users` returns `list[UserOut]`, where `UserOut` is `{id, username, display_name, role, is_active, must_change_password, locked_until, created_at, row_version}`.
    - `POST /api/v1/users` responds 201 with `UserOut`.
    - `PATCH /api/v1/users/{id}` responds 200 with `UserOut`.
    - `POST /api/v1/users/{id}/reset-password` responds 200 with `UserOut`.
    - Unknown id gives 404 with code `not_found`.

- [ ] **Step 1: Write failing tests.**
  - `test_create_user_forces_password_change`: the new user logs in, then `me.must_change_password` is true.
  - `test_create_user_duplicate_username_case_insensitive`: `Bob` after `bob` gives 409 with code `username_taken`.
  - `test_non_admin_cannot_manage_users`: parametrised over `release_admin`, `contributor` and `reader`, each of the 4 routes gives 403 with code `forbidden`.
  - `test_update_role_audits_diff`: `changes == {"role": {"from": "reader", "to": "contributor"}}`.
  - `test_update_stale_row_version_409`.
  - `test_deactivate_revokes_sessions`: the target's cookie gives 401 afterwards.
  - `test_cannot_remove_last_active_admin`: a sole admin demoting themselves, or deactivating themselves, gets 409 with code `last_admin`. With two admins, it succeeds.
  - `test_reset_password_revokes_and_forces_change`.
  - `test_role_change_effective_next_request`: demote a logged-in admin to reader, and their next `GET /api/v1/users` gives 403.
  - `test_display_name_length_validation`: an empty value or 101 characters gives 422 with code `validation_error`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(users): add admin user management with audited changes`

### Task 10: Audit log API and audit-coverage gate

**Files:**
- Create: `api/audit.py`, `api/schemas/audit.py`
- Test: `backend/tests/test_audit_api.py`, `backend/tests/test_audit_coverage.py`

**Interfaces:**
- Produces:
  - `GET /api/v1/audit-events?actor_id=&release_id=&action=&occurred_from=&occurred_to=&cursor=&limit=` (permission `VIEW`). It returns `{"items": [AuditEventOut], "next_cursor": str | null}`.
    - `AuditEventOut` is `{id, occurred_at, actor: {id, username, display_name} | null, action, entity_type, entity_id, release_id, changes}`.
    - Ordered by `id` descending; `cursor` is the last id seen. `limit` defaults to 50, max 200 (422 above).
    - `action` matches exactly, or by prefix when it ends with `.` (e.g. `auth.`).
  - `tests/test_audit_coverage.py` defines `MUTATING_ROUTES: list[RouteCase]` (method, path template, payload builder, expected action) for every mutating route **except** login, logout and change-password, which have their own tests. Plans 2 and 3 **append** to this list.
    - Each payload must make a real change, because a no-op update intentionally writes no audit row.

- [ ] **Step 1: Write failing tests.**
  - `test_list_filters_by_actor_and_action_prefix`.
  - `test_pagination_cursor`: 3 events with `limit=2` gives 2 items plus a cursor; the next page gives 1 item and `next_cursor: null`.
  - `test_reader_can_view_audit`.
  - `test_pending_change_blocks_other_routes` (from Task 8).
  - `test_every_mutating_route_writes_exactly_one_audit_event`: parametrised over `MUTATING_ROUTES`. The audit row count increases by exactly 1, with the expected action.
  - `test_audit_failure_rolls_back_change`: monkeypatch `services.audit.record` to raise `RuntimeError`. `POST /api/v1/users` then gives 500, and the user `carol` doesn't exist. Use `TestClient(raise_server_exceptions=False)`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** A 500 response uses the error body with code `internal_error` and logs the exception with `request_id`.
- [ ] **Step 4: Run** the full backend suite `uv run pytest -q`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(audit): add audit log API and audit coverage gate`

### Task 11: CLI — create-admin, migrate, export-openapi, serve

**Files:**
- Create: `cli.py`, `__main__.py`
- Test: `backend/tests/test_cli.py`

**Interfaces:**
- Produces `cli.main(argv: list[str] | None = None) -> int`, using argparse with these subcommands:
  - `create-admin --username U --display-name D [--password-stdin]`:
    - It prompts twice with `getpass` unless `--password-stdin`, which reads one line without its trailing newline.
    - It validates with `validate_new_password` and creates an `admin` with `must_change_password=False`.
    - It audits `user.created` with `actor_id=None` and `changes` including `"source": "cli"`.
    - It exits 1 with the message `User 'U' already exists.` if the user exists. It refuses (exit 1) if an active admin already exists, unless `--force`.
  - `migrate` runs Alembic `upgrade head` programmatically.
  - `export-openapi --output PATH` writes `create_app().openapi()` as pretty JSON with sorted keys and a trailing newline.
  - `serve` runs `uvicorn.run(create_app(), host="0.0.0.0", port=8000, proxy_headers=True, forwarded_allow_ips=settings.forwarded_allow_ips, log_config=None)`.

- [ ] **Step 1: Write failing tests.**
  - `test_create_admin_from_stdin`: exit 0; the user exists with role admin; one `user.created` row with `source: cli`.
  - `test_create_admin_refuses_second_admin`: exit 1.
  - `test_create_admin_rejects_weak_password`: exit 1 with the policy message on stderr.
  - `test_export_openapi_deterministic`: two runs give byte-identical output.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(cli): add create-admin, migrate, export-openapi and serve`

### Task 11.5: Impeccable design pass (controller + user, no subagent)

- [ ] Run `/impeccable shape` for the app shell, sign-in, change password, users admin and audit log. These are Operate-mode surfaces, and PRODUCT.md is the product context. Agree the visual direction with the user.
- [ ] Write `DESIGN.md` (and its sidecar) through Impeccable's flow. Scope: tokens (colour, type, spacing), the layout shell, form, table, status and alert patterns, and the interaction states that Plan 3's runbook will reuse.
- [ ] Commit `docs(design): establish DESIGN.md for the app shell and admin`.

### Task 12: Frontend scaffold, API client, sign-in and password change

**Files:**
- Create: `frontend/` with Vite React-TS. Configuration:
  - `tsconfig.json` `strict: true`;
  - `vite.config.ts` with a dev proxy from `/api` to `http://localhost:8000`, plus Vitest (`environment: "jsdom"`, `setupFiles: ["src/test/setup.ts"]`);
  - ESLint (typescript-eslint, react-hooks, jsx-a11y) and Prettier.
- npm scripts: `dev`, `build`, `lint`, `typecheck`, `test`, `gen:api` (`openapi-typescript src/api/openapi.json -o src/api/schema.ts`).
- Create: `src/api/{client.ts,openapi.json,schema.ts}`, `src/auth/{useSession.ts,RequireAuth.tsx,LoginPage.tsx,ChangePasswordPage.tsx}`, `src/app/{App.tsx,Layout.tsx,base.css}`, `src/main.tsx`, `src/test/{server.ts,render.tsx,setup.ts}`
- Test: `src/auth/LoginPage.test.tsx`, `src/auth/RequireAuth.test.tsx`, `src/api/client.test.ts`

**Interfaces:**
- Consumes: `openapi.json` from `release-manager export-openapi --output ../frontend/src/api/openapi.json`.
- Produces:
  - `client.ts`:
    - `class ApiError extends Error { status: number; code: string; fields?: {field: string; message: string}[] }`.
    - `setCsrfToken(token: string | null): void`.
    - `apiFetch<T>(path: string, init?: {method?: string; body?: unknown; background?: boolean}): Promise<T>`. It sends `credentials: "same-origin"`, `Content-Type: application/json` when there's a body, `X-CSRF-Token` on non-GET, and `X-Background-Refresh: 1` when `background`. It parses the error body into `ApiError` and returns `undefined` for 204.
  - `useSession()` is a TanStack Query `["me"]` hook. It returns `{ me: Me | null, isLoading }` and calls `setCsrfToken` on success; a 401 resolves to `me = null`.
  - Also `useLogin()`, `useLogout()` and `useChangePassword()` mutations that update `["me"]`.
  - `hasPermission(me: Me, p: string): boolean`.
  - `<RequireAuth permission?: string>`:
    - no session → `<Navigate to="/login" state={{from}} />`;
    - `must_change_password` → `/change-password`;
    - missing permission → an inline "You don't have access to this page." message.
  - Routes in `App.tsx`: `/login`, `/change-password`, `/` (Home: signed-in user name and role plus nav), `/admin/users`, `/admin/audit`.
  - `Layout` has a nav showing only the links the user is permitted, and a sign-out button.

- [ ] **Step 1: Write failing tests** (MSW handlers in `src/test/server.ts`).
  - `client.test.ts`: `sends csrf header on POST`, `throws ApiError with code`, `sets background header`.
  - `LoginPage.test.tsx`:
    - the inputs are labelled `Username` and `Password` and the button is `Sign in`;
    - a 401 shows `Invalid username or password.` in an element with `role="alert"`;
    - success navigates to `from` or `/`.
  - `RequireAuth.test.tsx`: redirects to `/login` without a session; redirects to `/change-password` when it is pending; shows the no-access message without permission.
  - `ChangePasswordPage.test.tsx`: shows the server's `fields` message next to the `New password` input; success navigates to `/`.
- [ ] **Step 2: Run** `cd frontend && npm test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement.** Forms use visible `<label>`s, `autocomplete="username"`/`"current-password"`/`"new-password"`, and errors linked via `aria-describedby`.
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test -- --run && npm run build`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): scaffold React app with sign-in and password change`

### Task 13: Frontend admin — users and audit log

**Files:**
- Create: `src/admin/users/{UsersPage.tsx,CreateUserForm.tsx,EditUserForm.tsx,api.ts}`, `src/admin/audit/{AuditLogPage.tsx,api.ts}`
- Test: `src/admin/users/UsersPage.test.tsx`, `src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: `apiFetch`, `ApiError`, the types in `schema.ts`.
- Produces:
  - `useUsers()` and `useCreateUser()`, `useUpdateUser()`, `useResetPassword()`. These invalidate `["users"]`.
  - `useAuditEvents(filters)` uses `useInfiniteQuery` keyed `["audit", filters]`.
  - Users page:
    - a table with columns Username, Display name, Role, Status (`Active`/`Deactivated`/`Locked until <time>`) and Actions;
    - a "Create user" form (username, display name, role select, temporary password);
    - per-row edit (display name, role, active toggle) sending `row_version`, and "Reset password".
  - A 409 `stale_row_version` shows `This user was changed by someone else. Reload and try again.`; a 409 `last_admin` shows the server message.
  - Audit page: a table with columns Time (local, with timezone abbreviation via `Intl.DateTimeFormat` `timeZoneName: "short"`), User, Action, Entity, Changes (`from → to` per field), plus filters for user, action prefix and date range, and a "Load more" button.

- [ ] **Step 1: Write failing tests.**
  - `creates a user and shows it in the table`.
  - `shows stale-row message on 409 stale_row_version`.
  - `shows last-admin message on 409 last_admin`.
  - `audit page renders from→to changes and loads more`.
  - `status is shown as text, not colour only`: the status cell contains the text `Deactivated`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test -- --run`. Expected: pass.
- [ ] **Step 5: Commit** `feat(web): add user administration and audit log pages`

### Task 14: Container image, SPA serving, dev stack, README

**Files:**
- Create: `docker/Dockerfile`, multi-stage:
  - `node:22-alpine`: `npm ci && npm run build`.
  - `python:3.12-slim` with uv: `uv sync --frozen --no-dev`. Copy `frontend/dist` to `/app/static`. User `app` (uid 10001). `ENV STATIC_DIR=/app/static`. `EXPOSE 8000`. `HEALTHCHECK` runs a Python urllib GET on `/healthz`. `CMD ["release-manager", "serve"]`.
- Create: `.dockerignore`, `.env.example` (every Settings variable with placeholder values and the comment `# generate with: python -c "import secrets; print(secrets.token_urlsafe(48))"` for `SECRET_KEY`), `README.md` (dev setup, `create-admin`, `migrate`, env vars, running tests, the production database note (the app's runtime database role must not be a superuser; run `migrate` as the schema-owner role so the audit trigger is created, and run the app as a role with only DML rights), GitHub repo settings to apply manually: branch protection on `main` requiring CI checks, Dependabot, secret scanning).
- Modify: `compose.yaml`:
  - add `backend`, built from the `docker/Dockerfile` build stage or run with `uv run uvicorn --reload`, port 8000, `mem_limit: 384m`;
  - add `frontend` (`npm run dev -- --host`, port 5173, `mem_limit: 384m`);
  - `env_file: .env`.
- Modify: `app.py` to mount `STATIC_DIR` when set: serve existing files, and return `index.html` for any GET whose path doesn't start with `/api/` or match `/healthz`/`/readyz` and accepts `text/html`.
- Test: `backend/tests/test_spa.py`

- [ ] **Step 1: Write failing tests** (with a temporary `STATIC_DIR` holding `index.html` and `assets/app.js`).
  - `test_spa_fallback_and_api_404`: `GET /admin/users` gives 200 HTML; `GET /api/v1/nope` gives 404 JSON with the error body.
  - `test_static_asset_served`: `GET /assets/app.js` gives 200.
  - `test_no_static_dir_no_spa`: without `STATIC_DIR`, `GET /admin/users` gives 404 JSON.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the SPA mount, the Dockerfile and the compose services.
- [ ] **Step 4: Verify.**
  - `uv run pytest tests/test_spa.py -v` passes.
  - `docker build -f docker/Dockerfile -t release-manager:dev .` succeeds.
  - `docker run --rm release-manager:dev id -u` prints `10001`.
  - `docker compose up -d` brings up the stack. After `docker compose exec backend release-manager migrate`, `curl -s localhost:8000/readyz` returns `{"status":"ready"}`.
- [ ] **Step 5: Commit** `build(docker): add production image, SPA serving and dev stack`

### Task 15: E2E harness and foundation flow

**Files:**
- Create: `compose.e2e.yaml` (project name `rm-e2e`; `db` without a volume; `app` from the production image with `SECURE_COOKIES=false`; port 8080; `mem_limit` db 256m, app 384m), `scripts/e2e.sh`, `e2e/{package.json,playwright.config.ts,tests/foundation.spec.ts}`
- `scripts/e2e.sh`:
  - `set -euo pipefail`;
  - build the image and run `docker compose -p rm-e2e -f compose.e2e.yaml up -d --wait`;
  - `exec app release-manager migrate`;
  - `exec -T app release-manager create-admin --username admin --display-name "E2E Admin" --password-stdin <<< "e2e-admin-password-123"`;
  - run `npx playwright test`;
  - **always** `down -v` in a trap;
  - afterwards, if the dev `backend` container is running, check `curl -sf localhost:8000/readyz`, and print a warning recommending `docker compose restart backend` if it fails. The dev reload watcher has died under memory pressure before.

- [ ] **Step 1: Write the failing spec** `foundation.spec.ts`:
  1. The admin signs in.
  2. They create user `ops1` (Release Admin) with a temporary password.
  3. The audit page shows `user.created`.
  4. They sign out.
  5. `ops1` signs in, is sent to change password, and sets a new one.
  6. `ops1` lands on Home showing `Release Admin`.
  7. `ops1` doesn't see the Users link.
  8. Going to `/admin/users` shows `You don't have access to this page.`
- [ ] **Step 2: Run** `./scripts/e2e.sh`. Expected: FAIL until wiring is complete, then PASS.
- [ ] **Step 3: Fix wiring issues found.** Expect cookie/CSRF and SPA fallback issues to surface here.
- [ ] **Step 4: Run** `./scripts/e2e.sh`. Expected: `1 passed`, and the stack is torn down (`docker compose -p rm-e2e ps` is empty).
- [ ] **Step 5: Commit** `test(e2e): add Playwright harness and foundation flow`

### Task 16: CI/CD workflows

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/dependabot.yml` (weekly: `pip` in `/backend`, `npm` in `/frontend` and `/e2e`, `github-actions` in `/`)

**Jobs**, triggered on `pull_request` and on `push` to `main`, with `permissions: contents: read` by default:
- `backend`:
  - service `postgres:16-alpine` with the `release_manager_test` database;
  - `astral-sh/setup-uv`, `uv sync --frozen`;
  - `ruff check`, `ruff format --check`, `mypy src`;
  - `pytest -q` with `TEST_DATABASE_URL`;
  - `pip-audit` (against `uv export --frozen --no-dev` output).
- `frontend`: Node 22, `npm ci`, `lint`, `typecheck`, `test -- --run`, `build`, `npm audit --audit-level=high`.
- `api-types` (needs `backend`): `release-manager export-openapi --output frontend/src/api/openapi.json`, `npm run gen:api`, then `git diff --exit-code frontend/src/api`. On failure it prints `Generated API types are stale: run export-openapi and gen:api`.
- `e2e` (needs `backend` and `frontend`): runs `./scripts/e2e.sh`, and uploads `playwright-report/` on failure.
- `publish`:
  - `if: github.ref == 'refs/heads/main' && github.event_name == 'push'`;
  - needs all of the above;
  - `permissions: packages: write`;
  - `docker/login-action` to GHCR with `GITHUB_TOKEN`;
  - `docker/build-push-action` with tags `ghcr.io/${{ github.repository }}:${{ github.sha }}` and `:main`.

- [ ] **Step 1: Validate locally.** Run `actionlint .github/workflows/ci.yml` (or `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:latest`). Expected: no findings.
- [ ] **Step 2: Push the branch and open a PR.** Expected: `backend`, `frontend`, `api-types` and `e2e` are green, and `publish` is skipped.
- [ ] **Step 3: Commit** `ci: add GitHub Actions pipeline and Dependabot`

---

## Done when
- `uv run pytest -q`, `npm test -- --run` and `./scripts/e2e.sh` all pass locally, and CI is green on the PR.
- A fresh clone plus the README steps gives a running app where an Admin can create users, users must change their temporary password, every change appears in the audit log, and the audit table rejects UPDATE/DELETE.
- Plan 2 can append to `MUTATING_ROUTES` and use `deps.require(Permission.X)`, `audit.record`, `audit.diff`, and the `release_id` column (adding the FK).
