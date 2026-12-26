# Release Manager

Release Manager is where engineering teams run a release: the components in it, the destinations (regions) it goes to, and a runbook of steps worked through for each destination on release night. Product context is in `PRODUCT.md`, the design system in `DESIGN.md`, and the reasoning behind each feature in `docs/superpowers/specs/`.

- **Backend:** FastAPI with sync endpoints, SQLAlchemy 2, Alembic and PostgreSQL, in `backend/`.
- **Frontend:** React + TypeScript (Vite), TanStack Query and React Router, in `frontend/`.
- **E2E:** Playwright, in `e2e/`.
- **Deploys:** merging to `main` deploys to Render and runs migrations. `main` takes squash-merged PRs only.

## Code Review Rules

Flag a change that breaks any of these. They protect security, data integrity, or what a person sees during a live release.

### Security and access

- Every `/api` route requires a session (`current_session`). A route that is meant to be public must be added to `PUBLIC` in `backend/tests/test_route_auth_gate.py`, with a reason, in the same change.
- Permission checks happen on the server, by `Permission` and `ROLE_PERMISSIONS`. Hiding a button in the UI is not access control.
- Never log, audit or return secrets: the Resend key, session tokens, raw password-reset tokens, password hashes. Emails in logs are masked (`s***@example.com`).
- Password-reset requests answer `202` whether or not the account exists. Any difference (status, body, timing, error) reveals which emails have accounts.

### Data integrity

- Every mutating route writes exactly one audit event and is listed in `MUTATING_ROUTES` in `backend/tests/test_audit_coverage.py`. A no-op update writes none.
- Updates to versioned rows check `row_version` and refuse a stale write with `409` code `stale_row_version`. The last writer must not silently win.
- Schema changes come as a new Alembic revision in `backend/alembic/versions/`, never as an edit to an existing one. Migrations run on deploy against live data, so a destructive change needs a safe path for existing rows.
- Timestamps are `timestamptz`, stored and sent in UTC. Planned dates are plain `date` values: never convert them through a timezone.
- Completed and cancelled releases are read-only (`READ_ONLY` in `domain/releases.py`). A new write to a release or its parts must be refused on the server with `release_read_only`, not only hidden in the UI.

### API contract

- After any API change, `frontend/src/api/openapi.json` and `frontend/src/api/schema.ts` must be regenerated in the same PR. CI fails when they are stale.
- Error responses keep the existing envelope, built in `backend/src/release_manager/errors.py`: `{"error": {"code", "message", "fields": [{"field", "message"}]}}`, with `fields` only when a field is at fault. The frontend matches on `code`, so changing an existing code is a breaking change.

### Frontend and design (`DESIGN.md` is the source of truth)

- Status is always a Status Pill with its word inside. Never show status as only a colour, dot, icon or row tint.
- Brand yellow means "current / next up" and nothing else: never warnings, highlights or decoration. Violet marks only what can be acted on or has focus.
- No position or sequence numbers as a visual element (step numbers, row positions, event ids). The one exception is a component's Deployment order on the Components page, a value people set.
- Deactivated, archived and cancelled items stay in their lists, faded, with their status word. They are never hidden.
- At most one filled violet button in a page head, plus one per open panel (its submit). Destructive actions are outline-only (danger-quiet) until hover or focus.
- Poppins is the only typeface. Its figures are proportional, so numbers that must line up are right-aligned.
- Keyboard and screen readers: controls must be reachable and named, and focus must not land on a hidden element after an action. Drag-and-drop reorders must keep their keyboard path and announcements.

### Tests

- Backend tests run with `-W error`, so a new warning (including a `ResourceWarning`, which Python 3.14 raises for unclosed responses) fails CI.
- A bug fix comes with a test that fails without the fix.
- Committed tests and docs use placeholder people and addresses (`sam.okafor`, `sam@example.com`), never real ones.
