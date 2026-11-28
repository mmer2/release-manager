# Release Manager — Design

Date: 2026-11-27
Status: Draft, awaiting approval
Product context: [PRODUCT.md](../../../PRODUCT.md)

Marking convention: **[decided]** = the user decided it. **[call]** = the designer's proposal, accepted without objection or left to the builder; change it freely if a reason appears. Unmarked statements describe the current state or follow directly from a decided item.

---

## 1. Intent

Today each sprint's release is managed in a spreadsheet copied from a template. It has an overview (release number, branch, PR links), a list of components that teams add during the sprint, and a runbook: about 20 steps, copied out once per region (EU, AU, US) and worked through on release night. The sheet's problems:

- Detailed instructions (commands, links, multi-line notes) don't format well.
- Components are typed in by hand every sprint.
- The structure is rigid. People add unlabelled columns for things it doesn't capture.
- Times are typed by hand and inconsistent (`2025-11:25`, mixed AM/PM and 24h).
- There is no reliable record of who did what, or when.

Release Manager replaces the spreadsheet with a web app. Success means the team runs a whole sprint release in it, from scoping to the last region's last step, and never opens the sheet.

### Goals (MVP)
- Create a release with a version, branch, and labelled links (PRs, SQL scripts, Jira query).
- Teams add components to the release from a shared component list, with config-change, data-layer and Jira fields.
- The release gets a runbook generated from a global template: release-wide steps plus one copy of the per-destination steps for each destination.
- Each destination's runbook is worked through as a checklist. Start and completion times are stamped automatically, and the user is recorded.
- Runbook instructions and notes render as Markdown (commands, code blocks, links).
- Username/password sign-in with four fixed roles.
- A complete, append-only audit trail of who did what and when.

### Non-goals (MVP)
- Integrations with GitHub, Jira, Azure DevOps, Bamboo, Teams or Slack. **[decided]**
- Automated runbook steps. Every step is carried out by hand outside the app. **[decided]**
- Live multi-user co-editing. One person drives each runbook; others watch. **[decided]**
- Any specific hosting platform. **[decided]**
- Workbook tabs deferred: prod secret/config changes per team, Jira tickets, sanity check services, QA-tenant feature-toggle enablement. **[decided]**

### Anti-goals: failure even if it technically works
- The audit trail can be bypassed. An action succeeds without an audit entry, or an entry can be edited or deleted.
- A destination's failed or incomplete step is hidden by a release-level rollup.
- Recording a step mid-release is slower or less clear than ticking a spreadsheet cell.
- Someone without the right role can change a release, a template or a user. Hidden buttons alone don't count as enforcement.

---

## 2. Users, roles and permissions

Users: Ops engineers, who run releases, and engineering Team Leads, who add their team's components and finalise merges. QA does not use the app today. **[decided]**

Four fixed roles, defined in code, one role per user. **[decided: Admin, Release Admin, Reader; call: Contributor, roles fixed in code]**

| Action | Admin | Release Admin | Contributor | Reader |
|---|---|---|---|---|
| Create / edit / deactivate users; assign roles; reset passwords | ✓ | | | |
| Manage component list, destination list, runbook template | ✓ | | | |
| Create / edit / cancel a release; add or remove destinations; edit, add, remove or reorder runbook steps in a release | ✓ | ✓ | | |
| Reopen a completed or cancelled release | ✓ | | | |
| Add a component to a release; edit or remove a component entry **they added** | ✓ | ✓ | ✓ | |
| Edit or remove **any** component entry | ✓ | ✓ | | |
| Change a runbook step's status; edit its notes | ✓ | ✓ | ✓ | |
| View releases and runbooks | ✓ | ✓ | ✓ | ✓ |
| View the audit trail (changed 2026-11-28: Administrators only) | ✓ | | | |

- The runbook template, component list and destination list are Admin-only. **[decided for template; call for components and destinations]**
- Contributors can change the status of **any** step. Ownership labels such as "Ops" and "ENG" are informational and are not tied to user accounts. **[call]**
- Permissions are enforced in the API on every request. The UI hides actions the user can't take, but that is convenience, not security.
- A role change takes effect on the user's next request, because the role is read from the database for each request rather than cached in the session.

Expected mapping: Ops → Release Admin, Team Leads → Contributor, everyone else → Reader. **[call]**

---

## 3. Domain model

```
User ─┬─< Session
      └─< AuditEvent (actor)

Component (catalogue)       Destination (catalogue)      TemplateStep (global template)

Release ─┬─< ReleaseLink
         ├─< ReleaseComponent >── Component
         ├─< ReleaseDestination >── Destination
         │        └─< RunbookStep (per-destination)
         └─< RunbookStep (release-wide, destination = null)
```

### Catalogues (Admin-managed)
- **Component**: `name` (unique, case-insensitive), `description` (e.g. "Project name: Example.Service.Public"), `is_active`. Archived rather than deleted, so history stays intact. Seeded by hand by an Admin. **[call]**
- **Destination**: `name` (e.g. "EU"), `code` (short, used in placeholders), `sort_order`, `is_active`. The workbook uses EU, AU, US.
- **TemplateStep**: the single global runbook template. **[decided: one global template]**
  - `position`, `title`, `description_md`, `default_notes_md`, `owner_label`, `scope`.
  - `owner_label` is free text, e.g. "Ops", "ENG", "QA", "ALL". **[call]**
  - `scope` is `release_wide` or `per_destination`.
  - `destination_ids` limits a per-destination step to some destinations, e.g. "Set US webservers unhealthy" runs in US only. Empty means all destinations.
  - Editing the template affects only releases created afterwards. Existing releases keep the copy they were given.

### Release
- **Release**: `version` (string, unique, e.g. "2523"), `git_branch`, `summary_md`, `status`, created/updated metadata, `row_version` for optimistic concurrency.
- **ReleaseLink**: `label`, `url`, `position`. Covers the "Core PR", "Prod Secrets PR", "Kungfu PR", "SQL scripts" and "Jira query" rows. URLs must be `http`/`https`.
- **ReleaseComponent**: `component_id`, `team` (free text, with autocomplete from previous values **[call]**), `config_change` (bool), `data_layer_change` (bool), `jira_refs` (free text), `notes_md`, `added_by`, `added_at`. A component may appear more than once if two teams ship changes to it; this is allowed but flagged in the UI. **[call]**
- **ReleaseDestination**: `destination_id`, `planned_at` (optional), `status`, `started_at`, `completed_at`. Regions run on different days.
- **RunbookStep**: a copy of a TemplateStep made when the runbook is generated.
  - `release_destination_id` is null for release-wide steps.
  - Fields: `position`, `title`, `description_md`, `notes_md`, `owner_label`, `status`, `started_at`/`started_by`, `completed_at`/`completed_by`, `status_reason`, `row_version`.

### Generating the runbook
- When a release is created, release-wide template steps are copied once. Per-destination steps are copied once for each selected destination they apply to.
- Adding a destination later copies the **current** template's per-destination steps for it.
- A destination can only be removed while none of its steps have started.
- **Placeholders [call]:** `{{destination.code}}` and `{{release.version}}` in a template's description or default notes are filled in when the copy is made. For example, `./db_deploy-LIVE_{{destination.code}}.ps1` becomes `./db_deploy-LIVE_EU.ps1`. After the copy the text is ordinary and editable, which covers exceptions like "repeat US2–US7".

### State machines **[call]**

**Step**: `not_started → in_progress → done`.

| From | Allowed to | Notes |
|---|---|---|
| `not_started` | `in_progress`, `done`, `skipped`, `failed` | Going straight to `done` stamps both start and completion. The sheet shows steps are often ticked without a separate start. |
| `in_progress` | `done`, `skipped`, `failed`, `not_started` (undo) | |
| `failed` | `in_progress` (retry), `done` (fixed manually), `skipped` | A failure never blocks a destination forever. |
| `done` / `skipped` | `failed` (found broken later), `in_progress` / `not_started` (undo) | |

- `skipped` and `failed` require `status_reason`.
- Undo clears the matching timestamp and user on the step.
- Failure history is kept on the step as well as in the audit trail. The step has a `last_failure_reason` and a `last_failed_at`/`last_failed_by`, which stay after it is resolved, so the runbook shows "failed earlier, resolved" without reading the audit log.
- Every transition is audited with from/to status and reason.

**Release destination status is derived, never set by hand:**
- `not_started`: no steps have started.
- `in_progress`: any step has started.
- `failed_attention`: any step is `failed`.
- `completed`: every step is `done` or `skipped`.

`started_at` and `completed_at` come from the first step's start and the last step's completion.

**Release**: a **stored** status column, `planning → in_progress → completed`, plus `cancelled` from any state except `completed`. It moves only on events, never by continuous recomputation.
- It becomes `in_progress` automatically on the first step transition out of `not_started`.
- It becomes `completed` automatically, **as part of a step transition**, when that transition leaves every release-wide step and every destination completed.
- Cancel is a manual Release Admin action with a required reason.
- Completed and cancelled releases are read-only. That covers metadata, components, destinations, steps and step statuses.
- **Reopen** (Admin only, reason required) sets the status to `in_progress` if any step has left `not_started`, otherwise `planning`.
  - Reopening alone never re-completes the release. It completes again only through a later step transition, or through an explicit "Mark complete" action (Release Admin), which is allowed only when every destination is completed.
  - Reopening a cancelled release follows the same rule.
- A cancelled release's `version` stays reserved. A replacement release needs a new version string. **[call]**
- Destination and release rollups never show `completed` while any step is `failed`.

### Audit trail
- **AuditEvent**: `id`, `occurred_at` (UTC), `actor_user_id` (null for failed logins with an unknown username), `action` (e.g. `release.created`, `step.status_changed`, `user.role_changed`, `auth.login_failed`), `entity_type`, `entity_id`, `release_id` (for per-release history), `changes` (JSONB before/after of the changed fields only), `ip`, `request_id`.
- The audit row is written **in the same database transaction** as the change. If either fails, both are rolled back. This is done by one audit service that every write path calls. A test checks that each mutating endpoint writes an event.
- Append-only at two levels:
  - the application has no update/delete path;
  - a Postgres trigger rejects `UPDATE`/`DELETE` on `audit_event`, so even a buggy migration or a manual change can't edit history.
- Kept forever. Volume is a few thousand rows per release.
- Passwords, password hashes, session tokens and CSRF tokens never appear in `changes`.

---

## 4. Screens (MVP)

The UI is for desktop and laptop. It must work at 1280px and stay usable down to about 1024px. **[call]**

1. **Sign in**, and **change password**, which is forced on first sign-in and after an Admin reset.
2. **Releases list**: version, status, destinations with per-destination progress (e.g. `EU 18/18 · AU 9/20 · US —`), and planned dates.
3. **Release detail**: overview (version, branch, summary, links), components table, and destinations with progress. Includes a History tab with this release's audit events.
4. **Runbook**: release-wide steps and a tab for each destination. Each step row shows the title, owner label, status control, start/completion time with the person who recorded it, and expandable rendered Markdown for the description and notes.
   - The page refreshes about every 5 seconds while the tab is visible.
   - The status control is the main interaction. One click starts or completes a step; skip and fail ask for a reason.
5. **Admin**: users, components, destinations, runbook template editor (with drag-to-reorder), and a global audit log filterable by user, release, action and date.

Detailed screen design is left to a later UI design pass, following PRODUCT.md's product principles.

---

## 5. Non-functional requirements **[call unless marked]**

| Area | Requirement |
|---|---|
| Scale | Tens of users, about one release per sprint, 3–5 destinations, about 20–60 steps per release. One Postgres instance, no cache, no queue. |
| Performance | p95 API response under 300 ms at this scale. Runbook page usable within 2 s on a normal corporate connection. |
| Concurrency | One driver per runbook, by convention only. The app does not enforce or record a driver, and any permitted user may change any step **[decided]**. Pages refresh every 5 s. Writes use optimistic concurrency (`row_version`), and a conflicting write returns 409 with "this changed, reload". |
| Time | Stored as UTC `timestamptz` and shown in the browser's timezone with the zone label. Step times are recorded by the server, never typed. |
| Availability | Single instance is fine. Release night is the critical window; no zero-downtime deployment requirement in the MVP. |
| Data protection | Hosting must provide daily Postgres backups and a tested restore. Stored personal data is limited to username, display name, and IP in audit events. |
| Observability | JSON logs to stdout with a request ID on every line. `/healthz` (process up) and `/readyz` (database reachable). Secrets and tokens are never logged. |
| Accessibility | WCAG 2.2 AA for the core flows. The runbook can be worked entirely by keyboard. Status is never shown by colour alone. |
| Browsers | Current Chrome, Edge and Firefox. |
| Language | English only. |

---

## 6. Architecture

**Approach [decided: option 1]**

| Option | Trade-off | Outcome |
|---|---|---|
| 1. FastAPI + React SPA | Most flexible UI and a clean API for future integrations; matches the user's React/Vitest experience. Auth and session handling must be assembled by hand, so security-sensitive code is ours to get right. Two codebases. | **Chosen** |
| 2. Django + server-rendered pages + HTMX | Least code. Sessions, CSRF, hashing, permissions and admin are built in. Less app-like UI; a public API comes later via DRF. | Recommended by the designer; not chosen |
| 3. Django + DRF + React | Built-in auth plus a React UI, but the most moving parts. | Rejected as unnecessary |

Mitigation for option 1: use proven libraries for every security primitive and keep our own code to thin, heavily tested glue (section 7).

### Shape
A **modular monolith in one container image**. FastAPI serves the JSON API under `/api/v1` and the built React app as static files on the same origin. **[call]** Same origin means:
- no CORS;
- cookies stay simple (`SameSite=Lax`);
- one image to deploy.

```
Browser (React SPA) ──HTTPS──> container: FastAPI ── /api/v1/* ── services ── SQLAlchemy ──> PostgreSQL
                                          └── /* → static SPA build (index.html fallback)
```

### Backend **[call]**
- Python 3.12, FastAPI, Pydantic v2, pydantic-settings (all configuration from environment variables).
- SQLAlchemy 2.0 with **synchronous** sessions and psycopg 3; Alembic for migrations. Synchronous is simpler to write and test, and at tens of users FastAPI's thread pool is more than enough.
- Layers: `api` (routers, request/response schemas) → `services` (business rules, permission checks, audit writes, one transaction per request) → `models`/`repositories`. Routers never touch the ORM directly.
- `uv` for dependency management, Ruff for lint and formatting, mypy (strict on `services`).
- Admin bootstrap CLI: `python -m release_manager create-admin`. It takes the username and prompts for the password; it does not take the password as an argument.

### Frontend **[call]**
- React + TypeScript (strict) + Vite.
- React Router for routing. TanStack Query for server state; its `refetchInterval` does the 5-second refresh and pauses when the tab is hidden.
- API types are generated from FastAPI's OpenAPI schema with `openapi-typescript`. CI fails if the generated types are out of date.
- Markdown: `react-markdown` with `rehype-sanitize`; raw HTML is not allowed.
- Drag-to-reorder: `dnd-kit`.
- Lint/format: ESLint + Prettier. Component library: decided in the UI design pass.

### Local development
- `compose.yaml`: Postgres, backend with reload, and the Vite dev server proxying `/api` to the backend.
- The developer machine's Docker VM has about 1.9 GiB of memory. E2E tests therefore run as a **separate** Compose project with a production-style image and are torn down afterwards, instead of running alongside the dev stack.

### Repository layout
```
backend/   (src/release_manager/..., tests/, alembic/, pyproject.toml)
frontend/  (src/..., tests/, package.json)
e2e/       (Playwright)
docker/    (Dockerfile: multi-stage — frontend build → Python runtime, non-root)
compose.yaml, compose.e2e.yaml, .env.example
.github/workflows/
docs/
```

---

## 7. Authentication and security

**Sign-in [decided: username/password; call: everything below]**
- Passwords are hashed with Argon2id (`pwdlib` / `argon2-cffi`). The minimum length is 12. Passwords are checked against a bundled list of common breached passwords; there are no composition rules.
- Sessions are server-side.
  - The session ID comes from `secrets.token_urlsafe(32)` and only its SHA-256 hash is stored.
  - The cookie is `HttpOnly; Secure; SameSite=Lax; Path=/`.
  - Sessions expire after 12 hours idle and 7 days absolute. Release nights are long.
  - The session ID is rotated at sign-in and when the password changes.
  - Background refresh requests send `X-Background-Refresh: 1` and do **not** extend the idle timeout, so a forgotten open tab still expires. Twelve hours idle comfortably covers a release night of active clicking. **[call]**
- CSRF: a per-session token is returned by `/api/v1/auth/me` and must be sent as `X-CSRF-Token` on every state-changing request. This is checked in addition to `SameSite`.
- Lockout: 5 failed attempts lock the account for 15 minutes. There is also a per-IP rate limit on the sign-in endpoint, done in-process, which is enough for a single instance.
  - The error message doesn't say whether the username exists.
  - Every sign-in, failure, lockout and sign-out is audited.
- Account lifecycle:
  - An Admin creates the user and sets a temporary password, which must be changed at first sign-in.
  - Deactivating a user ends all of their sessions immediately. Users are never deleted.
  - A password reset by an Admin also ends sessions and forces a change.
- Deferred: self-service password reset (needs email), single sign-on (OIDC/SAML), two-factor login.

**General**
- Permission checks happen in the services layer on every request, with one test per row of the permission matrix (section 2).
- All Markdown is sanitised when displayed. Link URLs are limited to `http`/`https`, which blocks `javascript:` links.
- Security headers:
  - a strict CSP with no inline scripts, which works because the SPA is served from the same origin;
  - `X-Content-Type-Options`;
  - `Referrer-Policy`;
  - `frame-ancestors 'none'`;
  - HSTS when served over TLS.
- Secrets come only from the environment. `.env.example` holds placeholders, and `.env` is gitignored.
- The container runs as a non-root user. The database user has no superuser rights. The audit trigger is created by migrations.
- Input validation: length limits on every text field (for example, titles 200 characters, Markdown 20,000), enforced by Pydantic and the database.
- Sample and seed data are made up. Real internal URLs, IPs and tenant IDs from the source workbook must not be committed.

---

## 8. Hosting and deployment **[decided: platform-agnostic]**

- The deliverable is **one OCI image** plus an external **PostgreSQL 16+** database. Configuration comes from environment variables: `DATABASE_URL`, `SECRET_KEY`, `ALLOWED_HOSTS`, `SECURE_COOKIES`, `LOG_LEVEL`.
- **Migrations** run as a separate command (`release-manager migrate`), not automatically at startup. This avoids two instances migrating at the same time and keeps rollback a deliberate step. **[call]**
- TLS terminates at whatever proxy or load balancer the host provides. The app trusts `X-Forwarded-*` headers only from configured proxies.
- The image runs unchanged on Azure Container Apps, AWS ECS/App Runner, Kubernetes, or a VM with Docker. Choosing the platform, writing IaC and setting up backups is a later step.
- **Rollback:** redeploy the previous image tag. Migrations must be backward-compatible with the previous release (expand, then contract), so rolling back the image never needs a schema downgrade.

---

## 9. Testing strategy

**[decided: unit and UI tests for the happy path; call: the trust-critical tests in addition]**

| Layer | Tooling | Scope |
|---|---|---|
| Backend unit/service | pytest | Happy paths for releases, components, runbook generation (including placeholders and destination-scoped steps), and step transitions. |
| Backend trust-critical | pytest | A parametrised permission-matrix test covering every role × action. Every mutating endpoint writes exactly one audit event in the same transaction, and a forced audit failure rolls back the change. The audit table rejects UPDATE/DELETE. Lockout and session expiry. A stale `row_version` returns 409. Rollups never show `completed` while a step is `failed`. |
| Backend API | pytest + FastAPI `TestClient`, real Postgres | The main flow end to end at API level. Tests run against Postgres, not SQLite, because the trigger, JSONB and `timestamptz` behaviour must be real. |
| Frontend | Vitest + React Testing Library | Runbook step control, release form, components table, and Markdown rendering (sanitisation case included). |
| E2E | Playwright against the production image | One main flow: Admin signs in → creates a Release Admin and a Contributor → Release Admin creates a release with two destinations → Contributor adds a component → Release Admin completes one destination's runbook → the audit log shows the actions. |

There's no coverage-percentage gate; the trust-critical list above is the gate.

---

## 10. CI/CD **[decided: GitHub; call: GitHub Actions details]**

- **On pull request:**
  - backend: Ruff, mypy, pytest with a Postgres service container;
  - frontend: ESLint, `tsc --noEmit`, Vitest, build, and a generated-API-types freshness check;
  - E2E: Playwright against the built image;
  - `pip-audit` and `npm audit --audit-level=high`;
  - Docker build.
- **On merge to `main`:** the same checks, then push the image to GHCR tagged with the commit SHA and `main`.
- **Deferred:** deployment. There is no environment to deploy to until hosting is chosen.
- **Repository settings** (manual, documented in README): branch protection on `main` requiring the checks above, Dependabot for pip/npm/actions, and secret scanning.

---

## 11. MVP vs deferred

**MVP:** everything in sections 2–10.

**Deferred, roughly by expected value:**
1. Hosting choice, IaC, automated deployment and backups.
2. Single sign-on and two-factor login, once hosting is chosen.
3. Jira integration: the "Jira tickets" tab, and linking components to tickets.
4. GitHub integration: PR status on release links.
5. Self-service password reset by email.
6. Prod secret / config-change tracking per team.
7. QA-tenant feature-toggle enablement records.
8. Sanity-check service list.
9. Notifications to Teams or Slack, e.g. "release started" or "destination complete".
10. Multiple runbook templates, e.g. per product or for hotfix releases.
11. Copying components from the previous release.

---

### Rollout **[decided]**
- No import tooling in the MVP. After deployment, an Administrator types in the runbook template (about 20 steps), the destinations and the component list by hand. Past releases stay in their spreadsheets and are not migrated.
- Template import/export (YAML or JSON) and importing historical releases are deferred.

## 12. Left to the builder
- Exact API routes and payload shapes, within the `/api/v1` convention and the permission matrix.
- Table and column naming, index choice (expect indexes on `audit_event(release_id, occurred_at)`, `audit_event(actor_user_id, occurred_at)` and `runbook_step(release_destination_id, position)`), and migration ordering.
- The breached-password list source and size.
- UI component library and visual design, which come from a later design pass.
