# System Settings: app URL and email provider on the page

Approved approaches: 2026-12-22. Status: approved 2026-12-22.

## Intent

Today the app URL and email are configured with environment variables (`APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`). Changing them means editing the Render service and redeploying. The owner wants both to be easy to configure: an Administrator sets them on Admin › System Settings, where the GitHub token already lives. Email also gains a second provider: AWS SES alongside Resend.

Success: an Administrator can point the app at its public address, pick Resend or AWS SES, enter that provider's credentials and the sender address, send a test email, and have password-reset emails go out through it. No redeploy, no Render access.

## Goals

- **App URL:** editable on System Settings.
- **Email provider:** chosen on System Settings: Off, Resend or AWS SES.
  - **Resend:** API key.
  - **AWS SES:** access key ID, secret access key and region.
  - **Both:** a sender address ("From").
- **Secrets are protected:** stored encrypted, never returned to the browser, never logged, never in the audit log. This is the GitHub token's pattern.
- **Safe deploy:** production keeps sending email exactly as today until someone saves values on the page.

## Non-goals

- Other providers (SendGrid, Postmark, SMTP servers).
- SES authentication other than access keys: IAM roles, instance profiles and assumed roles.
- Managing the provider itself: verifying domains, SES identities or sandbox status. That stays in the provider's console; the page only uses what is there.
- Bounces, complaints and delivery tracking.
- Making other environment settings editable (`SECRET_KEY`, `DATABASE_URL`, `SECURE_COOKIES` and the rest stay in the environment).

## Anti-goals

These would make it a failure even if it works:

- **Reset links pointing at the wrong site.** A bad app URL would send every user's password-reset link to someone else's site. It must be hard to get wrong (validation, `https` in production, visible in the test email) and always recorded (audit). Decided: no re-authentication or notification step. Administrators are trusted, and the audit log is the record.
- **A secret readable anywhere it shouldn't be:** in an API response, a log line, an audit row or an error message.
- **Email breaking silently on deploy.**
- **The password-reset request revealing whether an account exists:** through a different status, body, timing or error (AGENTS.md).

## Approaches considered

**Sending through SES**

| Option | Trade-off |
|---|---|
| **A. Each provider's HTTPS API** (chosen) | Keep the existing Resend client; add an SES client on the standard library, including AWS Signature Version 4. No new dependency, HTTPS works on any host, and errors read clearly. We own about 60 lines of signing code, pinned by AWS's published examples. |
| B. boto3 | AWS's own signing, but a large dependency (about 80 MB with botocore) for one call. |
| C. SMTP for both | Standard library only, but the SES SMTP password must be derived from the secret, SMTP failures explain less, and hosts may block outbound SMTP. |

**Moving off the environment variables**

| Option | Trade-off |
|---|---|
| A. The database wins, the environment is the fallback | Nothing changes on deploy, but the page has to show where each value comes from, and the env code lives on until a later clean-up. Chosen at first; dropped by the owner at the demo review. |
| B. Copy the environment into the database once | One source from day one, but a deploy-time copy has to encrypt secrets, and a failed copy breaks email silently. |
| **C. No fallback: the database only** (owner's decision, 2026-12-22 demo review) | One source from day one and the simplest code. `APP_URL`, `EMAIL_FROM` and `RESEND_API_KEY` stop being read. Email is off from the deploy until an Administrator enters the values; the owner accepts that gap. |

## Design

### Where the values come from

One settings row, edited on the page, is the only source. Nothing is read from the environment.

| Setting | Row field |
|---|---|
| App URL | `app_url` |
| Provider | `email_provider` (`off` / `resend` / `ses`; unset reads as off) |
| From | `email_from` |
| Resend API key | encrypted `resend_api_key` |
| SES access key ID | `ses_access_key_id` |
| SES secret access key | encrypted `ses_secret_access_key` |
| SES region | `ses_region` |

- **When email counts as configured:** the provider is not off, the app URL and From are set, and the provider's credentials are complete and readable. Otherwise emails are not sent: in development they are written to the log; with `SECURE_COOKIES=true` they are dropped, with a warning.
- **Provider choices on the page:** Off, Resend or AWS SES.
  - Choosing Off clears every saved credential.
  - Switching between Resend and AWS SES clears the other provider's credentials.
- **Read at send time, not at startup,** so a change applies to the next email.
- **Secrets:** encrypted like the GitHub token (Fernet, key derived by HKDF-SHA256 from `SECRET_KEY`, with its own `info` label). Never returned: the API says whether each is set and whether it can be read. A secret that can't be decrypted (after a `SECRET_KEY` change) counts as not set, and the page says "can't be read, enter it again", as the GitHub token does.
- **The SES access key ID** is not a secret but identifies the credential. The page shows it masked to its last four characters.

### App URL guard

- It must be an absolute `http://` or `https://` URL with a host, no query or fragment. It is stored without a trailing slash.
- With `SECURE_COOKIES=true` it must be `https://`.
- Every change writes an audit event with the old and new value.
- The test email's body includes the app URL, as today ("Emails from <app URL> reach you at this address."), so the sender sees the value in use.
- It can be changed but not cleared; with no app URL, no emails are sent.

### Sending

- **Resend:** unchanged client, given the effective key and From.
- **SES:** a new client calling SES v2 `SendEmail` (`POST https://email.<region>.amazonaws.com/v2/email/outbound-emails`), signed with SigV4.
  - Tests pin the signer against AWS's published SigV4 example values.
  - SES errors map to plain messages for the test email: for example, an unverified sender or recipient while in the SandBox, bad credentials, or a wrong region. The secret never appears in them.
- **Region:** chosen from a list of regions where SES is offered (the builder keeps the list in one place).
- **Responses:** every HTTP response and error from either provider is closed (tests run with `-W error`).

### Password reset

- **The request still answers `202` the same way** whether or not the account exists. Loading email settings from the database must not change its status, body or timing. If sending happens after the response today, it stays that way. Settings are read where the email is sent, with its own session if that is a background task.
- **Reset links use the effective app URL.**

### API

All routes are Administrator only (`MANAGE_SYSTEM`).

- **`GET /api/v1/system-settings`** gains the effective app URL and its source, plus email:
  - the provider and its source;
  - From and its source;
  - for each credential: set, readable and source (the access key ID masked);
  - the SES region;
  - `configured`;
  - `row_version`.
- **One write route per section:**
  - `PATCH` the app URL.
  - `PUT` the email configuration: provider, From, the credentials for that provider, region and `row_version`.
  - A credential omitted from the PUT keeps its saved value, so an admin can change From without re-entering the key.
  - Switching provider clears the other provider's saved credentials.
- **Writes check `row_version`** and refuse a stale page with `409 stale_row_version`. A no-op write records nothing.
- **Credentials are not checked with the provider on save.** Resend can't check a key without sending an email, and SES's check needs a permission a send-only key lacks. After a successful email save, the page's notice points to "Send test email". This is the builder's call, open to the owner's correction at review.
- **Each change writes exactly one audit event:**
  - app URL `{from, to}`;
  - email: the provider, From and region as from/to, plus which credentials were set or cleared (booleans only).
  - Both routes are added to `MUTATING_ROUTES`.
- **Validation errors use the existing envelope with `fields`.**
- **The existing Send test email** uses the saved settings, and reports the provider's reason on failure.
- **API types:** regenerate `openapi.json` and `schema.ts` in the same PR.

### Page

Approved by the owner from the clickable demo on 2026-12-22. The read-only environment list goes, and so does the page head's button; each section is edited in the ruled rows the GitHub section already uses:

```
System settings
How this app is configured.

App URL
  Address    https://releases.example.com
             [Change]

Email
  Send with  ( ) Off  (•) Resend  ( ) AWS SES
             Sends through Resend with an API key.
  From       [ Release Manager <releases@example.com> ]
  API key    Set  [Replace]                        (Resend)
             — or, for AWS SES —
  Access key ID       …MPLE  [Replace]
  Secret access key   Set  [Replace]
  Region              [ ap-southeast-2 ▾ ]
             [Save] [Cancel]
  ─────────
  Test       Sends a test email to sam@example.com.
             [Send test email]

GitHub
  (as today)
```

- **App URL** reads as a line with a quiet Change, which opens the field in place (Save, Cancel). Unset, it reads "Not set. No emails are sent until it is." with "Set address".
- **Send with** is three framed radios; a one-line hint under them says what the choice does. Off hides every other email row and Save until another provider is picked.
- **Secrets are password fields.** Once saved they read "Set" with Replace, never the value; while replacing, "Keep the saved one" backs out. An unreadable one reads "The API key can't be read. Enter it again." over an empty field.
- **Send test email** lives in the Email panel's Test row, under Save, as a quiet button (Save is the panel's one filled button). It is disabled, with the reason beneath, while the form has unsaved changes ("Save your changes first."), with no app URL ("Set the app URL first."), with no complete provider ("Choose a provider and save its settings first.") or when the Administrator has no email ("Add an email to your account to send a test.").
- **Errors:** a server error shows under its field, and focus moves to the first one.
- **After a save** the notice reads "Email settings saved. Send a test email to check them." ("Email turned off." for Off; "App URL saved." for the app URL).
- **DESIGN.md is updated.**

### Deploy and later clean-up

- **The migration only adds:** the settings row and nullable columns.
- **From the deploy, email is off** until an Administrator enters the app URL, provider, From and credentials on the page and sends a test email. Then `APP_URL`, `EMAIL_FROM` and `RESEND_API_KEY` are deleted from Render (left in place they are ignored). README and `.env.example` drop them.

## Constraints

From AGENTS.md: session-gated routes, server-side permissions, secrets never logged, audited or returned, emails masked in logs, `row_version` on versioned rows, new Alembic revisions only, API types regenerated, the error envelope, tests run with `-W error`, placeholder people and addresses in committed tests and docs.

## Left to the builder

- Table and column names, and whether the email settings share a row with the GitHub settings or have their own (own row recommended: different sections, different audit events).
- The SES region list and how it is kept current.
- Exact page copy beyond the sketch, within DESIGN.md.
- How the sending code receives effective settings (one resolver function both routes call).
