# System Settings: Email Provider and App URL Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Administrator sets the app URL and the email provider (Off, Resend or AWS SES, with credentials and From) on System Settings, and emails use them from the next send. Values not saved on the page still come from the environment.

**Architecture:**
- **Storage:** a single-row `system_settings` table holds the page's values. Secrets are sealed with the GitHub token's Fernet/HKDF scheme under their own labels.
- **Resolver:** one function, `services/system_settings.effective(db, settings)`, merges the row with the environment fallback. Every sender and link builder uses it.
- **SES:** a stdlib client calls SES v2 `SendEmail` with hand-written SigV4.
- **API:** two audited, `row_version`-checked write routes. The page is rebuilt from a clickable demo the owner approves first.

**Tech Stack:** FastAPI (sync), SQLAlchemy 2, Alembic, PostgreSQL, `cryptography` (already a dependency), `urllib`/`hmac`/`hashlib`; React + TypeScript, TanStack Query, Vitest + MSW.

**Spec:** `docs/superpowers/specs/2026-12-22-system-settings-email-and-app-url-design.md` (approved 2026-12-22).

## Global Constraints

- **Secrets:** the Resend API key and the SES secret access key are never returned, logged, audited or put in an error message. The SES access key ID is returned only masked: `"…" + last four characters`.
- **Sealing:** HKDF-SHA256 over `SECRET_KEY`, no salt, 32 bytes, urlsafe-base64 Fernet.
  - `info=b"release-manager/" + purpose`.
  - Purposes: `github-token` (unchanged, so saved GitHub tokens still open), `resend-api-key`, `ses-secret-access-key`.
  - A value that can't be opened counts as not set and is reported as `readable: false`.
- **Effective value:** the row when set, otherwise the environment (`APP_URL`, `EMAIL_FROM`, `RESEND_API_KEY`).
  - Row `email_provider` null means: `resend` if `RESEND_API_KEY` is set, otherwise `off`.
  - A provider saved on the page uses only page values for From and credentials. Nothing from the environment is mixed in.
- **Sources:** `"page"`, `"environment"`, `"unset"`.
- **Configured:** effective provider ≠ `off`, app URL set, From set, and the provider's credentials complete and readable.
  - Not configured → `LogSender(include_body=not secure_cookies)`, as today.
- **App URL:**
  - Absolute `http://` or `https://` with a host. No query, no fragment, no user info.
  - Trailing `/` stripped.
  - `https://` required when `SECURE_COOKIES=true`.
  - Blank clears the page value (environment fallback).
  - Unset everywhere → links use `http://localhost:5173`.
- **Providers on the request:** `environment` | `off` | `resend` | `ses`.
  - `environment` clears provider, From and every saved credential.
  - `off` clears every saved credential and keeps From.
  - Switching `resend` ↔ `ses` clears the other provider's credentials.
  - A credential omitted (null) keeps its saved value. If there is no saved value, it is a field error.
  - A changed SES access key ID needs the secret re-entered.
- **SES regions** (one tuple, `SES_REGIONS` in `services/ses.py`): `us-east-1, us-east-2, us-west-1, us-west-2, ca-central-1, sa-east-1, eu-west-1, eu-west-2, eu-west-3, eu-central-1, eu-central-2, eu-north-1, eu-south-1, ap-south-1, ap-southeast-1, ap-southeast-2, ap-southeast-3, ap-northeast-1, ap-northeast-2, ap-northeast-3, il-central-1, me-south-1, af-south-1`. The executor checks this list against AWS's "Amazon SES endpoints" page and ledgers any change.
- **SES call:** `POST https://email.{region}.amazonaws.com/v2/email/outbound-emails`.
  - JSON: `{"FromEmailAddress", "Destination": {"ToAddresses": [to]}, "Content": {"Simple": {"Subject": {"Data"}, "Body": {"Text": {"Data"}, "Html": {"Data"}}}}}`.
  - SigV4, service `ses`, 10-second timeout.
  - Every response and `HTTPError` is closed (tests run with `-W error`).
- **Error copy:**
  - SES or Resend failure on the test email: `The email could not be sent: <provider's reason>` (existing `EmailFailed`).
  - SES 403 reason: "AWS didn't accept the access key or secret."
  - Other SES errors: "AWS SES answered <status>: <AWS message>".
- **Field messages:**
  - From missing: "Enter the sender address."
  - From malformed: "Enter an address like Release Manager <releases@example.com>."
  - Credential missing: "Enter the API key." / "Enter the access key ID." / "Enter the secret access key."
  - Region: "Choose a region."
  - App URL: "Enter an address starting with https://." (or "…with http:// or https://." when cookies aren't secure), and "Leave out the ? and # parts."
- **Audit actions** (actor set, one per change, none for a no-op; changes compare the row's saved values before and after, so `null` means "not set on the page"):
  - `system.app_url_updated` `{"app_url": {"from", "to"}}`.
  - `email.settings_updated` with only the changed keys among `provider`, `email_from` and `ses_region` as `{"from", "to"}`. `ses_access_key_id` appears as `{"from", "to"}` masked. Credentials appear as `{"resend_api_key": "set" | "cleared", "ses_secret_access_key": "set" | "cleared"}`.
- **Placeholders:** in committed tests and docs: `sam.okafor`, `sam@example.com`, `releases@example.com`, `re_example`, the AWS example keys `AKIDEXAMPLE` / `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY`.
- **No frontend work starts before the owner approves the demo (Task 5).**

## Review Focus

1. **Production deploys with only today's env vars:** reset emails and the test email go through Resend exactly as before, and the page shows each value "From the server environment". Pinned in Task 3.
2. **`SECRET_KEY` changes after keys were saved:** the page says the key can't be read, email counts as not configured (reset emails logged or dropped as when unset), and nothing 500s. Pinned in Tasks 3 and 4.
3. **A provider error echoes the request** (AWS and Resend messages can include the sender or request details): no secret appears in the test-email error, the logs or the audit row. Pinned in Tasks 1 and 4 (`caplog`, response-body and audit asserts with the example secret).
4. **Saving only From** keeps the saved key, **switching Resend → SES** clears the Resend key, and **"environment"** clears everything. Pinned in Task 4.
5. **The password-reset request still answers `202`** with the same body for known and unknown addresses, now that sending reads the database. Settings are read inside the background task's own session. Pinned in Task 3.

---

### Task 1: Secret sealing and the SES client

**Files:**
- Create: `backend/src/release_manager/services/secret_box.py`, `backend/src/release_manager/services/ses.py`
- Modify: `backend/src/release_manager/services/github.py` (token functions delegate to `secret_box`)
- Test: `backend/tests/test_secret_box.py`, `backend/tests/test_ses.py`

**Interfaces:**
- Produces:
  - `seal(text: str, secret_key: str, *, purpose: str) -> str` and `open_sealed(ciphertext: str, secret_key: str, *, purpose: str) -> str | None`.
  - `SES_REGIONS: tuple[str, ...]`.
  - `sigv4_headers(*, method: str, url: str, body: bytes, region: str, service: str, access_key_id: str, secret_access_key: str, now: datetime) -> dict[str, str]` (returns `Authorization`, `X-Amz-Date`, `X-Amz-Content-Sha256`, `Host`).
  - `class SesSender(access_key_id: str, secret_access_key: str, region: str, sender: str, endpoint: str | None = None)` implementing `EmailSender.send(message)`. It raises `email.EmailSendError`, and its `__repr__` holds neither key.

- [ ] **Step 1: Write the failing tests.**
  - `test_seal_round_trips_per_purpose`: `open_sealed(seal("x", K, purpose="a"), K, purpose="b") is None`.
  - `test_github_tokens_still_open`: a ciphertext made by `github.encrypt_token` before the refactor opens with `open_sealed(..., purpose="github-token")`. Generate it in the test through `github.encrypt_token` and assert `github.decrypt_token` and `open_sealed` agree.
  - `test_sigv4_matches_aws_get_vanilla`: AWS SigV4 test suite case `get-vanilla`. `GET https://example.amazonaws.com/`, empty body, region `us-east-1`, service `service`, `AKIDEXAMPLE` / `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY`, `now=2015-08-30T12:36:00Z`. Expected `Authorization` equals `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31`.
    - The executor confirms these values against AWS's published suite before relying on them.
    - `sigv4_headers` must allow leaving `x-amz-content-sha256` out of the signed headers for this case. Give it an `include_content_sha256: bool = True` keyword.
  - `test_ses_sends_signed_request` (local `HTTPServer` fixture like `fake_resend` in `test_email.py`): the request path is `/v2/email/outbound-emails`, the JSON body matches the shape above, `Authorization` starts with `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/`, and the region `eu-west-1` and service `ses` are in the scope.
  - `test_ses_errors_name_no_secret` (parametrised):
    - 403 `{"message": "The security token included in the request is invalid."}` → `EmailSendError("AWS didn't accept the access key or secret.")`.
    - 400 `{"message": "Email address is not verified. The following identities failed the check in region EU-WEST-1: sam@example.com"}` → message starts `AWS SES answered 400: Email address is not verified`.
    - In both, the secret is not in `str(exc)`, not in `repr(sender)`, and not in `caplog.text`.
  - `test_ses_unreachable`: a connection refused raises `EmailSendError`.
- [ ] **Step 2: Run** `backend/.venv/Scripts/pytest.exe -W error tests/test_secret_box.py tests/test_ses.py tests/test_github.py -q`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.**
  - `secret_box` holds `_fernet(secret_key, purpose)`. `github.encrypt_token` and `decrypt_token` become one-line wrappers with `purpose="github-token"`.
  - `ses.py`: SigV4 per AWS's canonical request steps, with headers sorted and lower-cased and the payload hash SHA-256 hex.
  - Error reading mirrors `email._resend_message`: read at most 2 KB, keep `message`, close the error.
- [ ] **Step 4: Run** the tests, then `ruff check`, `ruff format --check`, `mypy src`. Expected: PASS, clean.
- [ ] **Step 5: Commit** `feat(email): secret sealing and an AWS SES client`.

### Task 2: The `system_settings` row

**Files:**
- Create: `backend/alembic/versions/0018_system_settings.py`, `backend/src/release_manager/models/system_settings.py`
- Modify: `backend/src/release_manager/models/__init__.py`
- Test: `backend/tests/test_schema.py`

**Interfaces:**
- Produces: model `SystemSettings`, table `system_settings`:
  - `id` int PK, `ck_system_settings_single_row` (`id = 1`)
  - `app_url` String(500) null
  - `email_provider` String(16) null, `ck_system_settings_email_provider` (`email_provider IN ('off','resend','ses')`)
  - `email_from` String(320) null
  - `resend_api_key_ciphertext` Text null
  - `ses_access_key_id` String(128) null
  - `ses_secret_access_key_ciphertext` Text null
  - `ses_region` String(32) null
  - `updated_by` FK `"user".id` ON DELETE RESTRICT, null
  - `updated_at` timestamptz null
  - `row_version` int, server default 1
  - Revision 0018 inserts row 1.

- [ ] **Step 1: Write the failing tests:** `test_system_settings_single_row` (exactly one row, id 1, `row_version` 1, every value null) and `test_system_settings_provider_values` (inserting `email_provider='smtp'` raises `IntegrityError`). `test_orm_metadata_matches_migrations` must stay green.
- [ ] **Step 2: Run** `pytest -W error tests/test_schema.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** the revision (literal `ck` names, as 0016 does) and the model.
- [ ] **Step 4: Run** the schema tests and the full backend suite (`pytest -W error -q`, timeout 600000 ms). Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): system_settings row for app URL and email`.

### Task 3: Effective settings and sending through them

**Files:**
- Create: `backend/src/release_manager/services/system_settings.py`
- Modify:
  - `services/email.py`: `sender_for` takes the effective settings.
  - `services/reset_email.py`: `build(user, raw_token, link_base: str)`.
  - `api/auth.py`: the reset background task resolves inside its session.
  - `api/system_settings.py`: the test email uses the effective values.
  - `config.py`: move app-URL validation into a shared function and drop `email_configured` and `link_base`.
  - `app.py`: the startup warning is removed.
- Test: `backend/tests/test_effective_settings.py`; update `tests/test_email.py`, `tests/test_password_reset*.py` and `tests/test_system_settings.py` where they build senders or links.

**Interfaces:**
- Consumes: Task 1 `open_sealed`, `SesSender`; Task 2 `SystemSettings`.
- Produces:
  - `Source = Literal["page", "environment", "unset"]`.
  - `@dataclass(frozen=True) EffectiveSettings`:
    - `app_url: str | None`, `app_url_source: Source`, `link_base: str`
    - `provider: Literal["off", "resend", "ses"]`, `provider_source: Source`
    - `email_from: str | None`, `email_from_source: Source`
    - `resend_api_key: str | None`, `resend_api_key_source: Source`, `resend_api_key_readable: bool`
    - `ses_access_key_id: str | None`, `ses_secret_access_key: str | None`, `ses_secret_readable: bool`, `ses_region: str | None`
    - `configured: bool`
    - `__repr__` without secrets.
  - `load(db: Session, *, lock: bool = False) -> SystemSettings` (locked reads use `populate_existing`, as `github_settings.load` does).
  - `effective(db: Session, settings: Settings) -> EffectiveSettings`.
  - `normalise_app_url(value: str, *, require_https: bool) -> str`, raising `ValueError` with the copy above. `config.py`'s `APP_URL` validator calls it.
  - `email.sender_for(eff: EffectiveSettings, *, secure_cookies: bool) -> EmailSender`.
  - `reset_email.build(user: User, raw_token: str, link_base: str) -> EmailMessage`.

- [ ] **Step 1: Write the failing tests** in `test_effective_settings.py`, with `Settings` built from the `settings` fixture via `model_copy(update=...)`:
  - `test_env_only_matches_today`: env `APP_URL`, `RESEND_API_KEY=re_example` and `EMAIL_FROM`, with an empty row. Expect provider `resend`, every source `environment`, `configured` true, and `sender_for` returning a `ResendSender`.
  - `test_page_values_win`: the row sets app URL and From → sources `page`, values from the row.
  - `test_page_provider_takes_no_env_values`: row provider `ses` with region and key ID, but no secret, plus env `RESEND_API_KEY`. Expect provider `ses`, `configured` false, and `resend_api_key is None`.
  - `test_ses_configured`: a complete SES row → `sender_for` returns a `SesSender` for that region.
  - `test_unreadable_key_counts_as_unset`: the Resend ciphertext is sealed under another secret → `resend_api_key_readable` false, `configured` false, and `sender_for` returns a `LogSender`.
  - `test_unset_everywhere_links_to_dev_server`: `link_base == "http://localhost:5173"`.
  - `test_normalise_app_url` (parametrised):
    - `"https://releases.example.com/"` → `"https://releases.example.com"`.
    - `"http://x"` with `require_https` → `ValueError`.
    - `"https://x/?a=1"`, `"ftp://x"`, `"https://"` → `ValueError`.
  - `test_reset_request_answers_alike`: with SES configured on the page and the test SES fake failing, `POST /api/v1/auth/password-reset/request` for a known and an unknown address answers `202` with equal bodies, and the reset link uses the page app URL (read from the captured message).
- [ ] **Step 2: Run** `pytest -W error tests/test_effective_settings.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In the reset background task, call `effective(db, settings)` inside the `with sessions_for() as db:` block, then build and send after commit.
  - `send_test_email` and the read route call `effective` once.
  - Update the existing tests that assumed `settings.email_configured` or `settings.link_base`.
- [ ] **Step 4: Run** the full backend suite, `ruff`, `mypy src`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(email): send through page settings, environment as fallback`.

### Task 4: Read and write routes

**Files:**
- Modify:
  - `services/system_settings.py`: `update_app_url`, `update_email`.
  - `domain/audit_actions.py`: `SYSTEM_APP_URL_UPDATED = "system.app_url_updated"`, `EMAIL_SETTINGS_UPDATED = "email.settings_updated"`.
  - `api/schemas/system_settings.py`, `api/system_settings.py`.
- Modify tests: `tests/test_system_settings.py`, `tests/test_audit_coverage.py` (add both routes to `MUTATING_ROUTES`).
- Regenerate: `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts` (`release-manager export-openapi --output ../frontend/src/api/openapi.json`, then `npm run -s gen:api`).
- Modify frontend fixtures so the frontend type-checks: `SystemSettingsPage.test.tsx` gains the new shape. **Fixtures only:** no component changes in this task (the demo gate).

**Interfaces:**
- Consumes: Task 3 `effective`, `load`, `normalise_app_url`.
- Produces:
  - `SettingOut{value: str | None, source: Source}`.
  - `SecretOut{set: bool, readable: bool, source: Source}`.
  - `EmailSettingsOut{provider, provider_source, email_from: SettingOut, resend_api_key: SecretOut, ses_access_key_id: str | None (masked), ses_secret_access_key: SecretOut, ses_region: str | None, configured: bool, regions: list[str]}`.
  - `SystemSettingsOut{app_url: SettingOut, email: EmailSettingsOut, row_version: int, test_recipient: str | None, github: GitHubSettingsOut}`. `app_url` becomes an object; `email_configured` and `email_from` move under `email`.
  - `AppUrlRequest{app_url: str | None, row_version: int}` → `PATCH /api/v1/system-settings/app-url` → `SystemSettingsOut`.
  - `EmailSettingsRequest{provider: Literal["environment","off","resend","ses"], email_from: str | None, resend_api_key: str | None, ses_access_key_id: str | None, ses_secret_access_key: str | None, ses_region: str | None, row_version: int}` → `PUT /api/v1/system-settings/email` → `SystemSettingsOut`.
  - Both requests use `extra="forbid"`, and both routes are `Admin` only.

- [ ] **Step 1: Write the failing tests** in `test_system_settings.py`:
  - `test_read_shows_sources_and_no_secrets`: env-only → `app_url.source == "environment"`. The response text contains neither `re_example` nor any ciphertext.
  - `test_app_url_saved_cleared_and_audited`: PATCH `"https://releases.example.com/"`.
    - Expect 200, value without the slash, source `page`, and one `system.app_url_updated` with `{from: env value, to}`.
    - PATCH `null` → source `environment`.
    - The same value again → no event.
  - `test_app_url_https_in_production`: with `secure_cookies=True`, `"http://releases.example.com"` → 422 `fields[0].field == "app_url"` with the https message.
  - `test_email_resend_saved`: PUT resend + From + `re_example`.
    - Expect `configured` true, `resend_api_key == {set: true, readable: true, source: "page"}`.
    - Audit changes compare the row's saved values, not the effective ones: `{"provider": {"from": null, "to": "resend"}, "email_from": {"from": null, "to": ...}, "resend_api_key": "set"}`. `re_example` is not in the JSON of the audit row.
  - `test_email_from_only_keeps_key`: then PUT resend + new From with `resend_api_key: null` → key still set, and the audit has only `email_from`.
  - `test_switch_to_ses_clears_resend`: PUT ses + From + `AKIDEXAMPLE` + secret + `eu-west-1`.
    - The Resend ciphertext in the row is now null.
    - `ses_access_key_id == "…MPLE"`.
    - The audit shows `{"resend_api_key": "cleared", "ses_secret_access_key": "set"}` and no secret text.
  - `test_environment_clears_everything`: PUT `environment` → every page value is null and the sources are back to `environment`.
  - `test_email_field_errors` (parametrised): resend without a key and none saved → `resend_api_key` "Enter the API key."; ses with region `mars-1` → `ses_region` "Choose a region."; From `"not an address"` → the From message.
  - `test_changed_access_key_needs_secret`: a new key ID with `ses_secret_access_key: null` → field error on `ses_secret_access_key`.
  - `test_stale_writes_refused`: both routes with an old `row_version` → 409 `stale_row_version` and no change.
  - `test_unreadable_secret_reported`: Resend ciphertext sealed under another secret → `readable: false`, `configured: false`, GET 200.
  - `test_test_email_via_ses_failure_names_no_secret`: SES configured, `SesSender.send` patched to raise `EmailSendError("AWS didn't accept the access key or secret.")` → 502 with that reason. The example secret is not in the body or `caplog.text`.
  - Audit coverage cases for both routes. A non-admin gets 403 on both.
- [ ] **Step 2: Run** `pytest -W error tests/test_system_settings.py tests/test_audit_coverage.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Both services lock the row, check `row_version`, validate, apply the provider rules from Global Constraints, bump `row_version`, set `updated_by`/`updated_at`, and write one audit event only when something changed.
  - Field errors use `ValidationFailed` with `fields`.
  - `normalise_app_url` gets `require_https=settings.secure_cookies`.
- [ ] **Step 4: Run** the full backend suite, `ruff`, `mypy src`, regenerate the API types, then `npm run -s typecheck` and `npx vitest run src/admin` in `frontend/` (fixtures updated so they compile and pass). Expected: all green.
- [ ] **Step 5: Commit** `feat(settings): app URL and email routes`.

### Task 5: Clickable UI demo: STOP for owner approval

**Files:**
- Create: `.superpowers/brainstorm/system-settings-email/` mockup HTML (git-ignored scratch), served with the brainstorming visual-companion server (`skills/brainstorming/scripts/start-server.sh --project-dir <repo>`; read `visual-companion.md` first).

- [ ] **Step 1: Build the demo** with the app's real tokens: link `frontend/src/app/base.css`, or copy its custom properties. Use Poppins and DESIGN.md's ruled settings rows. Work through the impeccable skill. It must be clickable and show:
  - **App URL:** the value with "From the server environment", an edit field and Save; the https field error.
  - **Email:** provider choice (Use server environment / Off / Resend / AWS SES).
    - Resend: From and API key ("Set · Replace" after saving).
    - SES: From, access key ID (masked once saved), secret access key, region list.
    - The "can't be read, enter it again" state, and a field error with focus.
    - The success notice pointing to "Send test email".
  - **GitHub:** the existing section unchanged below, for context.
  - **Sizes:** 1280px and 1024px.
- [ ] **Step 2: Show the owner** the demo URL and the list of states. **Stop.** Do not start Task 6 until the owner approves in chat.
- [ ] **Step 3: Record the approval** and any changes the owner asked for in the ledger. Write copy or layout changes into the spec's Page section. Commit the spec change `docs: approved System Settings demo`.

### Task 6: System Settings page

**Files:**
- Modify:
  - `frontend/src/admin/settings/SystemSettingsPage.tsx`, `api.ts`.
  - Create `AppUrlSection.tsx`, `EmailSettingsSection.tsx`.
  - `frontend/src/app/base.css`, `frontend/src/admin/audit/describe.ts`.
- Test: `SystemSettingsPage.test.tsx`, `AuditLogPage.test.tsx`.
- Docs: `DESIGN.md` (System settings), `README.md` and `.env.example` (the env vars are a fallback until a later release removes them).

**Interfaces:**
- Consumes: Task 4 shapes and routes; the Task 5 approved demo.
- Produces: hooks `useUpdateAppUrl()` and `useUpdateEmailSettings()`, invalidating `["system-settings"]` on settled, as the GitHub hooks do.

- [ ] **Step 1: Write the failing tests:**
  - **Sources:** each section shows its value and source ("From the server environment").
  - **App URL:** save sends `{app_url, row_version}`; the https error shows under the field and focus moves there.
  - **Email:** choosing AWS SES shows its fields and hides Resend's. Saving with the key untouched sends `resend_api_key: null`. "Can't be read" shows for an unreadable key. Secrets are `type="password"` and never prefilled. After save, the notice points to Send test email.
  - **Audit log:** `describe.ts` sentences "App URL changed from X to Y" / "App URL set to Y" / "App URL now from the server environment" and "Email provider changed from Resend to AWS SES", with change lines for From and region and "API key set"/"cleared", never a key.
- [ ] **Step 2: Run** `npx vitest run src/admin`. Expected: FAIL.
- [ ] **Step 3: Implement** to match the approved demo, through the impeccable skill. Run the frontend suite, typecheck, lint, Prettier and build. Look at the page at 1280px and 1024px against the demo.
- [ ] **Step 4: Run** `bash scripts/e2e.sh` (expected: all passed) and check `localhost:8000/readyz`.
- [ ] **Step 5: Commit** `feat(web): app URL and email on System Settings` and `docs: email settings on the page`.

## Before the PR

- **PR body:**
  - Production keeps its env values until an Administrator saves on the page.
  - After deploy: enter the values, send a test email, then delete `APP_URL`, `RESEND_API_KEY` and `EMAIL_FROM` from Render.
  - A later PR removes the fallback.
- **Final review:** with Review Focus and the ledger rulings.
