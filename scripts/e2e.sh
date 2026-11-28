#!/usr/bin/env bash
# Builds the production image, starts an isolated stack (project rm-e2e), runs Playwright
# against it, and always tears the stack down.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

COMPOSE=(docker compose -p rm-e2e -f "$ROOT/compose.e2e.yaml")
ADMIN_PASSWORD="e2e-admin-password-123"

cleanup() {
  status=$?
  "${COMPOSE[@]}" down -v --remove-orphans || echo "WARNING: failed to tear down rm-e2e" >&2

  # The dev reload watcher has died under memory pressure before; surface it early.
  if [ -n "$(docker compose --project-directory "$ROOT" ps --status running -q backend 2>/dev/null || true)" ]; then
    if ! curl -sf http://localhost:8000/readyz >/dev/null; then
      echo "WARNING: dev backend is running but /readyz failed. Run: docker compose restart backend" >&2
    fi
  fi
  exit "$status"
}
trap cleanup EXIT

"${COMPOSE[@]}" build app
"${COMPOSE[@]}" up -d --wait

"${COMPOSE[@]}" exec -T app release-manager migrate
"${COMPOSE[@]}" exec -T app release-manager create-admin \
  --username admin --display-name "E2E Admin" --password-stdin <<< "$ADMIN_PASSWORD"

cd "$ROOT/e2e"
npm ci
# CI sets PLAYWRIGHT_WITH_DEPS=1 so the runner also gets chromium's OS libraries.
if [ "${PLAYWRIGHT_WITH_DEPS:-0}" = "1" ]; then
  npx playwright install --with-deps chromium
else
  npx playwright install chromium
fi
npx playwright test
