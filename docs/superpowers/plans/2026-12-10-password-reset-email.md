# Email and Forgot-Password Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reusable Resend email service, a "Forgot your password?" reset-by-email flow, and a read-only Admin → System Settings page with a test-email button.

**Architecture:** Backend adds three settings, `services/email.py` (Resend or log-only sender), a `password_reset_token` table with `services/password_reset.py`, public `/api/v1/auth/password-reset/*` endpoints that send after the response, and an Administrator-only `/api/v1/system-settings` router. Frontend adds `/forgot-password`, `/reset-password` and `/admin/settings`.

**Tech Stack:** FastAPI (sync endpoints, `BackgroundTasks`), SQLAlchemy 2, Alembic, pydantic-settings, `urllib.request`; React + TypeScript, TanStack Query, React Router, Vitest + Testing Library + MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-password-reset-email-design.md`

## Global Constraints

- No new runtime Python dependency: Resend is called with `urllib.request` (10 s timeout).
- Settings: `APP_URL`, `RESEND_API_KEY` (`SecretStr`), `EMAIL_FROM`. Email is configured only when all three are set. `APP_URL` trailing slash stripped; must be `https://` when `SECURE_COOKIES=true`. Unconfigured → log-only sender; app still starts; link base falls back to `http://localhost:5173`.
- Never log, audit or return the Resend key or a raw reset token. Unknown-email requests log the email masked as `s***@example.com`.
- Token: `secrets.token_urlsafe(32)`, stored as SHA-256 (reuse `sessions._hash` pattern); 30-minute lifetime; single use; a new token marks the user's earlier unused tokens used; success marks all used; rows used/expired more than 7 days are deleted when a token is issued.
- `POST /api/v1/auth/password-reset/request` always `202` (unknown, null email, inactive, rate-limited, unconfigured); `422` only for an invalid email format.
- `POST /api/v1/auth/password-reset/confirm` → `204`; `400` code `reset_link_invalid`, message exactly "This reset link has expired or already been used."; `422` for password rules.
- `GET /api/v1/auth/password-reset/check?token=…` → `204` or the same `400`; does not consume.
- Limits: request 5/email/hour and 20/IP/hour (over-limit still `202`); confirm and check 20/IP/5 min → `429` code `rate_limited`.
- Audit actions: `auth.password_reset_requested` (actor null, only when an email is queued), `auth.password_reset_completed` (actor = target = user), `email.test_sent` (actor = Administrator, `changes` records recipient).
- Email subject "Reset your Release Manager password"; link `{APP_URL}/reset-password#token=…`; body states the username, "works once and expires in 30 minutes", and the ignore line from the spec.
- Copy (frontend): "Forgot your password?"; title "Reset your password"; lede "Enter the email on your account and we'll send you a link."; button "Send reset link"; confirmation "If an account uses that email, we've sent a link. It expires in 30 minutes." and "No email on your account? Ask an Administrator to reset your password."; reset title "Set a new password", button "Set password"; success notice "Password changed. Sign in with your new password."; System Settings rows App URL / Email / Sender address, Email value "Set up" or "Not set up: emails are written to the app log", button "Send test email".
- New permission `manage_system` (Administrator only, by `ROLE_PERMISSIONS[ADMIN] = frozenset(Permission)`).
- Every new public route is added to `PUBLIC` in `backend/tests/test_route_auth_gate.py` with a reason.
- After any API change: `uv run release-manager export-openapi --output ../frontend/src/api/openapi.json` (in `backend/`) then `npm run gen:api` (in `frontend/`); CI fails on stale types.
- Committed docs and tests use placeholder people (e.g. `sam.okafor`, `sam@example.com`).

## Review Focus

1. Email typed with spaces or capitals (`"  Sam@Example.COM "`) must match the stored lower-case email — pinned in Task 3.
2. Resend returns an error or times out — the request still answers `202`, nothing crashes, the log line has the status but not the key or link — pinned in Task 1 (sender) and Task 3 (background send).
3. Asking twice — the first link stops working, the second works — pinned in Task 2.
4. An account deactivated after the link was sent — confirm and check return `400`, password unchanged — pinned in Task 2.
5. Reset page opened with no `#token=` or a garbled fragment — shows the expired state without calling confirm — pinned in Task 5.

---

### Task 1: Email settings and service

**Files:**
- Modify: `backend/src/release_manager/config.py`
- Create: `backend/src/release_manager/services/email.py`
- Modify: `.env.example`
- Test: `backend/tests/test_email.py`, `backend/tests/test_config.py`

**Interfaces:**
- Produces:
  - `Settings.app_url: str | None`, `Settings.resend_api_key: SecretStr | None`, `Settings.email_from: str | None`, property `Settings.email_configured -> bool`, property `Settings.link_base -> str` (`app_url` or `"http://localhost:5173"`).
  - `services/email.py`: `@dataclass(frozen=True) EmailMessage(to: str, subject: str, text: str, html: str)`; `class EmailSendError(Exception)`; `class EmailSender(Protocol): def send(self, message: EmailMessage) -> None`; `ResendSender(api_key: str, sender: str, endpoint: str = "https://api.resend.com/emails")`; `LogSender()`; `def sender_for(settings: Settings) -> EmailSender`; `def mask_email(email: str) -> str`.

- [ ] **Step 1: Write the failing tests**

`test_config.py` (build `Settings` with the existing helper/kwargs pattern in that file):
- `test_email_unconfigured_by_default`: no email vars → `email_configured is False`, `link_base == "http://localhost:5173"`.
- `test_email_configured_needs_all_three`: only two set → `False`; all three → `True`.
- `test_app_url_strips_trailing_slash`: `"https://r.example.com/"` → `"https://r.example.com"`.
- `test_app_url_must_be_https_with_secure_cookies`: `secure_cookies=True, app_url="http://r.example.com"` raises `ValidationError`; with `secure_cookies=False` it is accepted.
- `test_resend_key_not_in_repr`: `"re_secret" not in repr(settings)`.

`test_email.py`:
- `test_resend_sender_posts_expected_request`: start a stdlib `http.server` on `127.0.0.1:0` in a thread recording the request; `ResendSender("re_key", "RM <rm@example.com>", endpoint=url).send(EmailMessage("sam@example.com","Subj","T","<p>H</p>"))`; assert method POST, header `Authorization: Bearer re_key`, `Content-Type: application/json`, JSON body `{"from":"RM <rm@example.com>","to":["sam@example.com"],"subject":"Subj","text":"T","html":"<p>H</p>"}`.
- `test_resend_sender_raises_on_error_status`: server answers 422 `{"message":"Invalid from"}` → `EmailSendError` whose str contains `422` and `Invalid from` and not `re_key`.
- `test_resend_sender_raises_on_network_error`: endpoint `http://127.0.0.1:1` → `EmailSendError`.
- `test_log_sender_logs_message` (caplog INFO): contains recipient, subject and text.
- `test_sender_for_picks_by_configuration`: unconfigured → `LogSender`; configured → `ResendSender`.
- `test_mask_email`: `"sam@example.com"` → `"s***@example.com"`; `"x@y.z"` → `"x***@y.z"`.

- [ ] **Step 2: Run to verify they fail**

Run (in `backend/`): `uv run pytest tests/test_email.py tests/test_config.py -q`
Expected: FAIL (import error / missing attributes).

- [ ] **Step 3: Implement**

Settings fields with a `model_validator(mode="after")` for the https rule; `field_validator` stripping the slash and treating blank strings as `None`. `ResendSender.send` uses `urllib.request.Request(..., method="POST")`, `urlopen(timeout=10)`, maps `HTTPError` (read Resend's `message`) and `URLError`/`TimeoutError` to `EmailSendError`; logs `email sent to=<masked>` at INFO on success. `.env.example` gains the three variables with comments (key: "from resend.com/api-keys; leave unset to log emails instead").

- [ ] **Step 4: Run to verify they pass**

Run: `uv run pytest tests/test_email.py tests/test_config.py -q` → PASS. Then `uv run ruff check . && uv run ruff format --check . && uv run mypy src` → clean.

- [ ] **Step 5: Commit**

```bash
git add backend/src/release_manager/config.py backend/src/release_manager/services/email.py backend/tests/test_email.py backend/tests/test_config.py .env.example
git commit -m "feat(api): email settings and a Resend or log-only email service"
```

### Task 2: Reset tokens (model, migration, service)

**Files:**
- Create: `backend/src/release_manager/models/password_reset.py` (register in `models/__init__.py`)
- Create: `backend/alembic/versions/0013_password_reset_token.py` (revision `"0013"`, down `"0012"`)
- Create: `backend/src/release_manager/services/password_reset.py`
- Modify: `backend/src/release_manager/domain/audit_actions.py`
- Test: `backend/tests/test_password_reset_service.py`

**Interfaces:**
- Consumes: `passwords.hash_password`, `passwords.validate_new_password(plain, *, username, field="password")`, `sessions.revoke_all(db, user_id)`, `audit.record(...)`, `clock.utcnow`.
- Produces:
  - Model `PasswordResetToken(id: UUID, user_id: UUID FK user.id ON DELETE CASCADE, token_hash: bytes unique, created_at, expires_at, used_at: datetime | None)`.
  - `TOKEN_LIFETIME = timedelta(minutes=30)`
  - `def issue(db: Session, user: User) -> str` — returns the raw token; supersedes the user's unused tokens; purges rows used/expired > 7 days; writes `auth.password_reset_requested`.
  - `def find_usable(db: Session, raw_token: str) -> PasswordResetToken | None` — unknown, used, expired, or inactive user → `None`.
  - `def confirm(db: Session, raw_token: str, new_password: str) -> User` — raises `ValidationFailed(code="reset_link_invalid", message="This reset link has expired or already been used.")` when not usable; password rules raise as `validate_new_password` does (field `new_password`); on success sets hash, clears `must_change_password`, `failed_login_count = 0`, `locked_until = None`, bumps `row_version`, marks all the user's tokens used, `revoke_all`, writes `auth.password_reset_completed`. Flushes only; caller commits.
  - Audit constants `AUTH_PASSWORD_RESET_REQUESTED`, `AUTH_PASSWORD_RESET_COMPLETED`, `EMAIL_TEST_SENT = "email.test_sent"`.

- [ ] **Step 1: Write the failing tests** (use `db_session` and `factories.make_user`; travel time with `time_machine`)
- `test_issue_stores_only_a_hash`: raw token not in any column; `token_hash == sha256(raw)`.
- `test_token_works_for_30_minutes`: usable at +29 min, `None` at +31 min.
- `test_new_token_supersedes_old` (Review Focus 3): `a = issue`, `b = issue` → `find_usable(a) is None`, `find_usable(b)` not None.
- `test_confirm_sets_password_and_clears_flags`: user locked (`failed_login_count=5`, `locked_until` future) with `must_change_password=True` and two sessions → after confirm: `verify_password(new)`, flags cleared, sessions revoked, token used, audit row `auth.password_reset_completed` with actor = target = user.
- `test_confirm_twice_fails`: second confirm raises `ValidationFailed` code `reset_link_invalid`.
- `test_confirm_rejects_deactivated_user` (Review Focus 4): issue, then `is_active=False` → `find_usable` `None`, confirm raises, password unchanged.
- `test_confirm_applies_password_rules`: password equal to username → raises the same error `validate_new_password` raises, token still usable.
- `test_issue_audits_request_without_token`: one `auth.password_reset_requested` row, actor null, entity the user, raw token absent from `changes`.
- `test_issue_purges_old_rows`: a token used 8 days ago is deleted on the next issue; one used 6 days ago remains.
- `test_migration_round_trip` is covered by the existing schema tests; add the table to `tests/test_schema.py` expectations if that file enumerates tables.

- [ ] **Step 2: Run to verify they fail**

Run: `uv run pytest tests/test_password_reset_service.py -q` → FAIL (import error).

- [ ] **Step 3: Implement** the model, migration (indexes: unique `token_hash`, index on `user_id`), service and audit constants.

- [ ] **Step 4: Run to verify they pass**

Run: `uv run pytest tests/test_password_reset_service.py tests/test_schema.py -q` → PASS; ruff/mypy clean.

- [ ] **Step 5: Commit**

```bash
git add backend/src/release_manager/models backend/alembic/versions/0013_password_reset_token.py backend/src/release_manager/services/password_reset.py backend/src/release_manager/domain/audit_actions.py backend/tests
git commit -m "feat(api): single-use password reset tokens"
```

### Task 3: Reset endpoints and the reset email

**Files:**
- Modify: `backend/src/release_manager/api/auth.py`, `backend/src/release_manager/api/schemas/auth.py`
- Modify: `backend/src/release_manager/services/rate_limit.py`
- Create: `backend/src/release_manager/services/reset_email.py`
- Modify: `backend/tests/test_route_auth_gate.py` (`PUBLIC` += the three routes, reason "password reset: no session yet")
- Modify: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (regenerated)
- Test: `backend/tests/test_password_reset_api.py`

**Interfaces:**
- Consumes: Task 1 `sender_for`, `EmailMessage`, `EmailSendError`, `mask_email`, `Settings.link_base`; Task 2 `issue`, `find_usable`, `confirm`.
- Produces:
  - Schemas `PasswordResetRequest(email: Email)` (reuse the `Email` annotated type from `schemas/users.py`), `PasswordResetConfirm(token: str (1..200 chars), new_password: str)`.
  - Limiters `reset_request_email_limiter` (5 / 1 h), `reset_request_ip_limiter` (20 / 1 h), `reset_token_limiter` (20 / 5 min); add all three to the autouse reset fixture in `conftest.py`.
  - `reset_email.build(user: User, raw_token: str, settings: Settings) -> EmailMessage`.
  - Routes `POST /password-reset/request` (202), `GET /password-reset/check` (204), `POST /password-reset/confirm` (204).

- [ ] **Step 1: Write the failing tests** (patch `release_manager.services.email.sender_for` — or the name `api.auth` imports — with a fake recording sender)
- `test_request_known_email_sends_link`: active user with email → `202`, empty body; fake got one message to that address, subject exact, text contains the username and `http://localhost:5173/reset-password#token=`; the token in the link passes `check` (`204`).
- `test_request_matches_case_and_spaces` (Review Focus 1): stored `sam@example.com`, request `"  Sam@Example.COM "` → one message sent.
- `test_request_unknown_email_is_silent`: `202`, nothing sent, no audit row, log line contains `s***@example.com` and not the full address.
- `test_request_ignores_null_email_and_inactive`: both → `202`, nothing sent.
- `test_request_invalid_email_is_422`.
- `test_request_rate_limited_still_202`: sixth request for the same email in an hour → `202`, only five messages.
- `test_send_failure_is_logged_not_raised` (Review Focus 2): fake raises `EmailSendError("Resend 500: boom")` → response `202`, ERROR log contains `boom`, log text contains neither the raw token nor the key.
- `test_confirm_success_then_login`: confirm `204`; login with the new password succeeds; old session cookie now `401`.
- `test_confirm_invalid_token_400`: body code `reset_link_invalid`, exact message.
- `test_confirm_password_rules_422`: field error on `new_password`.
- `test_check_does_not_consume`: check twice `204`, then confirm `204`.
- `test_token_endpoints_rate_limited`: 21st check from one IP → `429` code `rate_limited`.
- `test_reset_email_content`: `build(...)` with `APP_URL=https://r.example.com` → link `https://r.example.com/reset-password#token=<raw>`; text and html both contain username, "expires in 30 minutes", and "your password hasn't changed".

- [ ] **Step 2: Run to verify they fail**

Run: `uv run pytest tests/test_password_reset_api.py tests/test_route_auth_gate.py -q` → FAIL.

- [ ] **Step 3: Implement**

`request` handler: validate body, hit both limiters (email key = normalised email), look up an active user with that email, `issue`, `db.commit()`, then `background_tasks.add_task(_send_reset, message, settings)` where `_send_reset` calls `sender_for(settings).send` and logs `EmailSendError` at ERROR. The `202` path does no extra work when no user matches beyond the lookup. `check`/`confirm` hit `reset_token_limiter` by IP; `confirm` commits after `password_reset.confirm`. Regenerate the OpenAPI JSON and `schema.ts`.

- [ ] **Step 4: Run to verify they pass**

Run: `uv run pytest -q` (whole backend suite) → PASS; ruff/mypy clean; `git diff --stat frontend/src/api` shows the regenerated files.

- [ ] **Step 5: Commit**

```bash
git add backend frontend/src/api
git commit -m "feat(api): forgot-password request, check and confirm endpoints"
```

### Task 4: System settings API

**Files:**
- Modify: `backend/src/release_manager/domain/roles.py` (`MANAGE_SYSTEM = "manage_system"`)
- Create: `backend/src/release_manager/api/system_settings.py`, `backend/src/release_manager/api/schemas/system_settings.py`; register router in `app.py`
- Modify: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (regenerated)
- Test: `backend/tests/test_system_settings.py`, update `backend/tests/test_roles.py` if it enumerates permissions

**Interfaces:**
- Consumes: Task 1 `Settings.email_configured`, `sender_for`, `EmailMessage`, `EmailSendError`; Task 2 `EMAIL_TEST_SENT`; `deps.require(Permission.MANAGE_SYSTEM)`.
- Produces:
  - `GET /api/v1/system-settings` → `SystemSettingsOut(app_url: str | None, email_configured: bool, email_from: str | None)`.
  - `POST /api/v1/system-settings/test-email` → `204`; `422` code `no_email` ("Add an email to your account first.") when the Administrator has none; `502` code `email_failed` with message "The email could not be sent: <Resend message>" on `EmailSendError`. Sends synchronously (an Administrator wants the result). Audits `email.test_sent` with `changes={"to": <address>}`.

- [ ] **Step 1: Write the failing tests**
- `test_admin_reads_settings`: values reflect `Settings`; response JSON has no key containing `key` or `resend`.
- `test_non_admin_forbidden`: Release Admin and Reader → `403` on both routes.
- `test_test_email_sends_to_self_and_audits`: fake sender receives one message to the admin's email, subject "Release Manager test email"; audit row recorded.
- `test_test_email_without_address_422`.
- `test_test_email_failure_502`: fake raises `EmailSendError("Resend 403: domain not verified")` → `502`, message contains "domain not verified".
- `test_unconfigured_test_email_uses_log_sender`: no email settings → `204` and an INFO log line with the recipient.

- [ ] **Step 2: Run to verify they fail** — `uv run pytest tests/test_system_settings.py -q` → FAIL.

- [ ] **Step 3: Implement**, then regenerate OpenAPI and `schema.ts`.

- [ ] **Step 4: Run to verify they pass** — `uv run pytest -q` → PASS; ruff/mypy clean.

- [ ] **Step 5: Commit**

```bash
git add backend frontend/src/api
git commit -m "feat(api): Administrator system settings with a test email"
```

### Task 5: Forgot-password and reset pages

**Files:**
- Create: `frontend/src/auth/passwordReset.ts` (hooks), `frontend/src/auth/ForgotPasswordPage.tsx`, `frontend/src/auth/ResetPasswordPage.tsx`
- Modify: `frontend/src/auth/LoginPage.tsx` (link; show `location.state.notice` as the success notice), `frontend/src/app/App.tsx` (public routes `/forgot-password`, `/reset-password` beside `/login`), `frontend/src/app/base.css` if new rules are needed, `DESIGN.md`
- Test: `frontend/src/auth/ForgotPasswordPage.test.tsx`, `frontend/src/auth/ResetPasswordPage.test.tsx`, `frontend/src/auth/LoginPage.test.tsx`

**Interfaces:**
- Consumes: Task 3 routes; `apiFetch`, `ApiError`, `AuthShell`, `Field`; password field rules/hint used by `ChangePasswordForm`.
- Produces: `useRequestPasswordReset()`, `useCheckResetToken(token: string | null)`, `useConfirmPasswordReset()`; `readResetToken(hash: string): string | null` (returns the `token` value from `#token=…`, `null` when missing or empty).

- [ ] **Step 1: Write the failing tests** (MSW handlers for the three routes)
- Login: a link named "Forgot your password?" to `/forgot-password`; a `notice` in router state renders as a status message.
- Forgot: submitting `sam@example.com` posts `{email}` and replaces the form with the two confirmation sentences and "Back to sign in"; a `422` shows the field error; the confirmation is identical whatever the server knows (one test is enough: the request always resolves 202).
- Reset: with `#token=abc` and check `204` → form "Set a new password"; mismatched confirm shows the field error without calling confirm; confirm `204` navigates to `/login` and shows "Password changed. Sign in with your new password."; confirm `422` shows the field error; check `400` → "This reset link has expired or already been used." with a link "Send a new link" to `/forgot-password`.
- `readResetToken`: `""`, `"#"`, `"#token="`, `"#foo=bar"` → `null`; `"#token=abc"` → `"abc"` (Review Focus 5); with `null`, the page shows the expired state and makes no request.

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/auth` (in `frontend/`) → FAIL.

- [ ] **Step 3: Implement** with the exact copy from Global Constraints; layout per DESIGN.md's sign-in pattern (AuthShell). Add DESIGN.md entries for both pages. Read impeccable's craft floor before the UI edit.

- [ ] **Step 4: Run to verify they pass** — `npx vitest run` → PASS; `npm run typecheck && npm run lint && npx prettier --check src` clean.

- [ ] **Step 5: Commit**

```bash
git add frontend/src DESIGN.md
git commit -m "feat(web): forgot-password and reset-password pages"
```

### Task 6: System Settings page

**Files:**
- Create: `frontend/src/admin/settings/api.ts`, `frontend/src/admin/settings/SystemSettingsPage.tsx`
- Modify: `frontend/src/app/nav.ts` (last admin item: `/admin/settings`, label "System settings", description "How the app is configured, and a test email.", permission `manage_system`), `frontend/src/app/App.tsx` (route guarded like the other admin routes), `DESIGN.md`
- Test: `frontend/src/admin/settings/SystemSettingsPage.test.tsx`, nav/menu test that already enumerates items

**Interfaces:**
- Consumes: Task 4 routes; `useSession` (`me.email` for the disabled state).
- Produces: `useSystemSettings()`, `useSendTestEmail()`.

- [ ] **Step 1: Write the failing tests**
- Renders rows App URL / Email / Sender address; unconfigured shows "Not set up: emails are written to the app log" and "Not set" for missing values.
- "Send test email" → success notice "Test email sent to sam@example.com."; `502` shows the server message as an alert.
- Administrator with no email: button disabled with hint "Add an email to your account to send a test."
- Admin menu lists "System settings" only for a user with `manage_system`.

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/admin/settings src/app` → FAIL.

- [ ] **Step 3: Implement** per DESIGN.md panels (read-only definition rows on a white panel; one primary action in the page head). Add the DESIGN.md entry.

- [ ] **Step 4: Run to verify they pass** — full `npx vitest run`, typecheck, lint, prettier → clean.

- [ ] **Step 5: Commit**

```bash
git add frontend/src DESIGN.md
git commit -m "feat(web): Admin system settings page with a test email"
```

### Task 7: End-to-end and docs

**Files:**
- Create: `e2e/tests/password-reset.spec.ts`
- Modify: `README.md` (configuration: the three variables, Resend domain verification, log-only behaviour)

- [ ] **Step 1: Write the e2e tests**
- From `/login`, follow "Forgot your password?", submit an email → confirmation text visible.
- Open `/reset-password#token=not-a-real-token` → "This reset link has expired or already been used."
- As the seeded Administrator, open Admin → System settings → "Email" row shows "Not set up: emails are written to the app log".

- [ ] **Step 2: Run** — `bash scripts/e2e.sh` → all pass (the new spec included). Then `curl -s -o /dev/null -w "%{http_code}" http://localhost:8000/readyz` → `200` (restart the dev backend if not).

- [ ] **Step 3: Commit**

```bash
git add e2e/tests/password-reset.spec.ts README.md
git commit -m "test(e2e): forgot-password and system settings; docs: email configuration"
```
