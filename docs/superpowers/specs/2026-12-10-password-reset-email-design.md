# Email and "Forgot your password?" — design

Date: 2026-12-10. Status: approved in conversation, pending doc review.

## Intent

The app will send email. Password reset is the first and simplest use, so this work builds a
small, reusable email service and uses it for one feature: a person who has forgotten their
password can get a reset link by email instead of waiting for an Administrator to set a
temporary password.

Later emails (release notifications, an Administrator "send reset link" button) will reuse the
same service; they are out of scope here.

## Goals

- A reusable backend email service that sends through the Resend API.
- "Forgot your password?" on the sign-in page → enter an email → if an active account has that
  email, it receives a single-use link to set a new password. The email also states the
  account's username, since sign-in is by username.
- An Admin → System Settings page (Administrators only) showing how the app is configured for
  email, with a "Send test email" button.
- The App URL (the public base address used to build links) is configuration.

## Non-goals

- Admin-triggered reset links from the Users page (natural follow-up).
- Any other email (notifications, invites).
- Signing in by email. Sign-in stays by username.
- Editing any setting from the UI. System Settings is read-only plus the test button.
- HTML templating engines or a template editor.

## Anti-goals (failure even if it technically works)

- The form reveals whether an email has an account (different message, status, or timing).
- A reset link that works twice, works after 30 minutes, or works after a newer link was sent.
- A reset that leaves old sessions signed in, or skips the audit log.
- Reset links built from the request's Host header or any value a user can change in the UI.
- The Resend API key or a raw reset token appears in logs, the audit log, the API, or the UI.
- The app fails to start, or sign-in breaks, because email isn't configured.

## Constraints

- Backend: FastAPI with sync endpoints, SQLAlchemy 2, Alembic, pydantic-settings
  (`backend/src/release_manager/config.py`). Python: standard library first (user rule), so the
  Resend call uses `urllib.request`; no new runtime dependency.
- Frontend: React + TypeScript + Vite, Testing Library + MSW, design per DESIGN.md (impeccable).
- Users: `username` unique, lower-case; `email` optional (null for older accounts), unique,
  lower-case (`models/user.py`). Existing: lockout fields, `must_change_password`,
  `sessions.revoke_all`, `passwords.validate_new_password`, `rate_limit.SlidingWindowLimiter`
  (in-memory, per process), audit service and action names in `domain/audit_actions.py`.
- Main is PR-only; merge deploys to Render and runs migrations.
- Committed docs use placeholder names (repo is public).

## Approaches considered (App URL and settings)

- **A. Configuration only.** App URL, Resend key and sender address are environment settings.
  Simplest and safest; Administrators can't see the setup.
- **B. Editable System Settings.** App URL stored in the database, editable by Administrators.
  Easy to change, but a compromised Administrator account could point every reset link at
  another site and harvest tokens, and a typo silently breaks resets.
- **C. Configured in the environment, shown in System Settings.** Chosen. Values come from the
  environment as in A; Admin → System Settings shows them read-only with a test-email button.
  Gets the user's System Settings section and a way to prove email works, without making the
  link target editable.

The Resend API key is environment-only in every approach and never displayed.

## Design

### Configuration (`Settings`)

| Variable | Type | Default | Notes |
|---|---|---|---|
| `APP_URL` | URL | none | Public base, e.g. `https://releases.example.com`. Trailing slash stripped. Must be `https://` when `SECURE_COOKIES=true`; `http://` allowed otherwise. |
| `RESEND_API_KEY` | secret | none | `SecretStr`; never logged. |
| `EMAIL_FROM` | string | none | e.g. `Release Manager <releases@example.com>`; the domain must be verified in Resend. |

Email is **configured** when all three are set. When it isn't, the app still starts; the email
service uses a log-only sender (writes recipient, subject and body to the app log at INFO,
link included) so local development and tests work without Resend. `APP_URL` falls back to
`http://localhost:5173` only for building links in the log-only case.

`.env.example`, the README configuration section and Render setup notes gain the three
variables.

### Email service (`services/email.py`)

- `EmailMessage(to, subject, text, html)` and a `send(message)` function backed by a sender
  chosen at startup: `ResendSender` (POST `https://api.resend.com/emails`, bearer key, JSON
  `{from, to: [to], subject, text, html}`, 10 s timeout) or `LogSender`.
- Raises `EmailSendError` on non-2xx or network failure; logs status and Resend's error message
  (never the key or the body's link).
- Sending for password reset runs after the response (FastAPI `BackgroundTasks`) so the request
  takes the same time whether or not an account matched. Failures there are logged and not
  retried.

### Reset tokens (new table `password_reset_token`)

- Columns: `id`, `user_id` (FK, cascade), `token_hash` (bytea, unique), `created_at`,
  `expires_at`, `used_at` (nullable).
- Token: `secrets.token_urlsafe(32)`; stored as a SHA-256 hash (same pattern as session tokens).
- Lifetime 30 minutes. Single use. Issuing a new token marks the user's earlier unused tokens
  used. A successful reset marks all of the user's tokens used.
- Expired and used rows older than 7 days are deleted opportunistically when a token is issued.

### API

All under `/api/v1/auth`, unauthenticated. Like login, they carry no CSRF token: the token is bound to a session and these requests have none.

- `POST /password-reset/request` `{email}` → always `202` with no body, whatever happens:
  unknown email, no email on account, deactivated account, rate limited, or email not
  configured. Email is normalised with the existing `domain.identity.normalize_email`; an invalid format is a
  `422` (that reveals nothing about accounts). When an active account matches, a token is
  issued and the email is queued.
- `POST /password-reset/confirm` `{token, new_password}` →
  - `204` on success: password set (existing rules via `validate_new_password` with the
    account's username), `must_change_password` cleared, `failed_login_count` and
    `locked_until` cleared, all sessions revoked, token used, audit entry written. The person
    is not signed in automatically.
  - `400` `reset_link_invalid` for unknown, used or expired tokens, or a deactivated account;
    one message for all: "This reset link has expired or already been used."
  - `422` for password-rule failures, same shape as change-password errors.
- `POST /password-reset/check` with `{token}` (a POST so the token never sits in a URL or the access log) → `204` if the token is currently usable, else the same
  `400`, so the page can show the expired state before the person types a password. Does not
  consume the token.

Rate limits (new `SlidingWindowLimiter` instances): request — 5 per email per hour and 20 per IP
per hour; over-limit requests still return `202` and send nothing. Confirm and check — 20 per
IP per 5 minutes, `429` when exceeded (as login).

### Audit

- `auth.password_reset_requested` — only when an email is actually queued; actor null, target
  the user. Records no token.
- `auth.password_reset_completed` — actor and target the user.
- `email.test_sent` — actor the Administrator; records the recipient.

Requests for unknown emails are not audited (nothing to attach them to); they are logged at
INFO with the email masked (`s***@example.com`).

### Email content

Subject: "Reset your Release Manager password". Plain text and simple HTML (inline styles,
no images), in the product's voice:

> Someone asked to reset the password for your Release Manager account.
> Your username is **sam.okafor**.
> [Set a new password] — this link works once and expires in 30 minutes.
> If you didn't ask, you can ignore this email; your password hasn't changed.

Link: `{APP_URL}/reset-password#token=…` (fragment, so the token isn't sent in server logs or
Referer headers; the page reads it and posts it).

### Frontend

- **Sign-in page:** a quiet "Forgot your password?" link under the form → `/forgot-password`.
- **`/forgot-password`** (public, same layout as sign-in): title "Reset your password", lede
  "Enter the email on your account and we'll send you a link." Email field, primary "Send reset
  link", quiet "Back to sign in". After submit, the form is replaced by: "If an account uses
  that email, we've sent a link. It expires in 30 minutes." plus "No email on your account? Ask
  an Administrator to reset your password." and "Back to sign in".
- **`/reset-password`** (public): reads the token from the fragment, calls `check`. Usable →
  "Set a new password" form with New password (length hint) and Confirm, primary "Set
  password"; reuses the change-password field rules and errors. Success → navigate to
  `/login` with the notice "Password changed. Sign in with your new password." Invalid →
  "This reset link has expired or already been used." with a link to request a new one.
- **Admin → System Settings** (`/admin/settings`, Administrators only, last item in the Admin
  menu): a read-only panel of rows — App URL, Email (Set up / Not set up: emails are written to
  the app log), Sender address. A "Send test email" button sends to the signed-in
  Administrator's own email (disabled with a hint when they have none); shows a success
  notice or the error. Backed by `GET /api/v1/system-settings` and
  `POST /api/v1/system-settings/test-email` (matching the existing `/api/v1/<resource>` routers), both Administrator-only server-side.

DESIGN.md gains entries for the three new pages.

### Testing

- Backend: token issue/hash/expiry/single-use/supersede; request always 202 (unknown email,
  null email, inactive, rate limited); confirm success clears lockout and flag, revokes
  sessions, audits; invalid/expired/used token 400; password rules 422; check endpoint;
  ResendSender request shape against a fake HTTP server; LogSender; settings validation
  (https rule, partial config = not configured); admin endpoints' role checks; test-email.
- Frontend: link on sign-in; forgot form and its fixed confirmation; reset page usable /
  invalid / success / rule errors; System Settings rendering and test-email states; Admin menu
  entry only for Administrators.
- e2e: the request confirmation page and the invalid-link page. Reading the emailed link from
  the app log is impractical in e2e, so the full request → reset path is covered by backend tests.

## Left to the builder

- Exact HTML of the email, within the content above.
- File and component names, following existing patterns.
- Migration details for the new table.

## Calls made without the user (check these)

- Reset links last 30 minutes, work once, and a newer link cancels older ones.
- Rate limits: 5/email/hour and 20/IP/hour for requests.
- The token goes in the URL fragment, not the query string.
- After resetting, the person signs in again rather than being signed in automatically.
- Resend is called with the standard library, not the `resend` package.
- Rate limits are in-memory per process, as login's are today; fine for one instance.
