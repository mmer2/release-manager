# Release Manager

FastAPI + PostgreSQL backend (`backend/`) and React + Vite frontend (`frontend/`), shipped as one container image: the backend serves the built SPA and the API under `/api/v1`.

Prerequisites: Docker, [uv](https://docs.astral.sh/uv/), Node 22.

## Configuration

Copy the example file first. Compose refuses to start without it.

```sh
cp .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"   # paste into SECRET_KEY
```

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | | SQLAlchemy URL, e.g. `postgresql+psycopg://rm:rm@localhost:5432/release_manager` |
| `SECRET_KEY` | yes | | At least 32 characters |
| `ALLOWED_HOSTS` | no | `localhost,127.0.0.1,testserver` | Comma-separated (`a.example,b.example`) or JSON (`["a.example","b.example"]`) |
| `SECURE_COOKIES` | no | `true` | Set `false` only for plain-HTTP local development; `true` adds `Secure` cookies and HSTS |
| `LOG_LEVEL` | no | `INFO` | |
| `FORWARDED_ALLOW_IPS` | no | `127.0.0.1` | Proxies whose `X-Forwarded-*` headers are trusted |
| `STATIC_DIR` | no | unset | Built frontend directory; the image sets `/app/static`. Unset means API only |
| `SESSION_IDLE` / `SESSION_ABSOLUTE` | no | `PT12H` / `P7D` | ISO 8601 durations |

Commands run from `backend/` read `.env` there or in the repo root (`../.env`), so the file from the step above works as is. The example `SECRET_KEY` is rejected at startup; generate a real one. `migrate` and `create-admin` only need `DATABASE_URL`. `/healthz` and `/readyz` ignore `ALLOWED_HOSTS` so probes by IP work.

### Email

Password reset links ("Forgot your password?" on the sign-in page) are emailed through Resend or Amazon SES. An Administrator sets this up under Admin → System settings: the app URL (the address links in emails start with; `https` when `SECURE_COOKIES` is `true`), then the provider, the sender address and its credentials. Keys are stored encrypted with a key derived from `SECRET_KEY` and are never shown again, logged or audited; if `SECRET_KEY` changes they must be entered again. Until all of it is saved, nothing is sent: with `SECURE_COOKIES=false` (local development) each email, link included, is written to the app log at `INFO` so you can follow it; with `SECURE_COOKIES=true` only the masked recipient and subject are logged, since a reset link in production logs would let a log reader take over the account.

Before sending, verify the sender's domain with the provider (Resend: its SPF and DKIM records; SES: a verified identity, and production access to leave the SES sandbox). For SES, use an IAM user's access key allowed `ses:SendEmail` in the chosen region. "Send test email" on the same page sends to the Administrator's own address and reports the provider's error if the send fails.

Release emails (a release created, ready, back in planning or cancelled) go to the addresses listed under "Release emails" on the same page, and to the release's owner. An empty list turns them off. Each release's History shows what was sent. In local development without a provider, the email is logged once rather than once for each address.

`APP_URL`, `RESEND_API_KEY` and `EMAIL_FROM` are no longer read; delete them from the host's environment.

## Development

### Compose (database, backend with reload, Vite)

```sh
docker compose up -d --build
docker compose exec backend release-manager migrate
docker compose exec backend release-manager create-admin --username admin --display-name "Admin"
```

**Test in the UI at http://localhost:5173** (Vite serves your current code and proxies `/api` to the backend). http://localhost:8000 is the API only in the dev stack; it does not serve the app, because the copy built into the image would go stale. The backend container mounts `backend/src` and reloads on change; the frontend container mounts `frontend/`. Each app container is limited to 384 MiB. On a small Docker VM, run only the database in compose and the apps on the host.

### Host-run apps with the compose database

```sh
docker compose up -d db

# backend (terminal 1)
cd backend
uv sync
uv run release-manager migrate
uv run release-manager create-admin --username admin --display-name "Admin"   # prompts for a password
uv run uvicorn release_manager.app:create_app --factory --reload

# frontend (terminal 2)
cd frontend
npm ci
npm run dev        # http://localhost:5173, proxies /api to http://localhost:8000
```

Set `API_PROXY_TARGET` to point the Vite proxy somewhere else.

`create-admin` refuses to run when an active Administrator already exists unless `--force` is given. Use `--password-stdin` to pipe the password in non-interactive setups.

## Tests and checks

The backend tests need Postgres running (`docker compose up -d db`); the `release_manager_test` database is created by `docker/initdb`. Override with `TEST_DATABASE_URL`.

```sh
cd backend
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run mypy src

cd frontend
npm test -- --run
npm run lint && npm run typecheck && npm run build
```

## Container image

```sh
docker build -f docker/Dockerfile -t release-manager:dev .
docker run --rm -p 8000:8000 --env-file .env release-manager:dev   # DATABASE_URL must be reachable from the container
```

The image runs as non-root user `app` (uid 10001), serves the SPA from `/app/static`, listens on 8000, and has a `/healthz` health check. `/readyz` also checks the database. Run migrations with the same image: `docker run --rm --env-file .env release-manager:dev release-manager migrate`.

## Production database note

The app's runtime database role must not be a superuser. Run `migrate` as the schema-owner role so the audit trigger is created, and run the app as a role with only DML rights (`SELECT`, `INSERT`, `UPDATE`, `DELETE` on the tables, plus sequence usage). Use separate `DATABASE_URL` values for the two.

## GitHub repository settings (apply manually)

- Branch protection on `main`: require pull requests and require the CI status checks to pass before merging.
- Enable Dependabot alerts and security updates.
- Enable secret scanning and push protection.
