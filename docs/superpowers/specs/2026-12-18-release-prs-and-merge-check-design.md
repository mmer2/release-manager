# Release PRs and the merge check: design

Approved in conversation on 2026-12-18. Mockups: `.superpowers/brainstorm/1887-1797570713/content/prs-demo.html` and `prs-demo-v2.html` (git-ignored, local only).

## Intent

Each release ships from a branch named after its version (`2523`) in every repo the release touches. Today a person tracks those pull requests in a spreadsheet: the 2523 runbook's "Release overview" lists one PR per repo (`litmoscorp/Litmos_Core#11057`, `Litmos_ProdSecrets#217`, `Litmos_Kungfu#237`). On release night someone has to open each one to see whether it's merged.

This change does two things:

1. A release lists its **PRs** in place of free-form Links, and the single Git branch field goes (it was always "the version", and a release spans several repos anyway).
2. The app **checks each PR's merge state** on GitHub and shows it on the row, so nobody has to open them on the night.

## Goals

- PRs are first-class on a release: GitHub pull request links only, shown as repo and number.
- Each PR shows whether it is merged, open, or closed without merging, kept fresh without anyone asking.
- An Administrator sets the GitHub token and the re-check interval in Admin › System Settings, without a redeploy.

## Non-goals

- Links that aren't GitHub PRs (Jira queries, docs). A separate field comes later; this change keeps the old entries stored so that field can pick them up.
- Gating completion on merged PRs. Status is shown, not enforced.
- Webhooks, GitHub Apps, or GitHub Enterprise Server. `github.com` only, through a token.
- Checking branches directly. The PR is what gets checked.

## Anti-goals

- The token must never be readable back from the app, its API, its logs or its audit log, and must not sit in the database in plain text.
- A slow or down GitHub must not slow the release page down.
- A status shown as only a colour or icon (DESIGN.md: status is always a Status Pill with its word).

## Approaches considered

**PRs vs Links** (the user chose 1):
1. A new PRs list (its own table); existing links that are GitHub PRs are copied in, the rest stay stored but hidden. Nothing entered is lost.
2. Convert Links in place; non-PR links are deleted. Simpler, loses data.
3. Rename only and validate new entries. Smallest, but the section stays mixed and the check must skip entries.

**When to ask GitHub** (the user chose 1):
1. Store each PR's status and re-check on view when it's older than the interval; Merged is final. Fast page, few calls, history of changes.
2. Ask live on every page load. Simple, but every view (and the 5-second refresh on release night) waits on GitHub.
3. GitHub webhooks. Instant, but needs a public signed endpoint and per-repo or org setup.

**Credential** (the user chose 1): 1. a fine-grained personal access token (read-only pull requests); 2. a GitHub App installed on the org. The user will test with a token from their personal account.

## Delivery

Two parts, each its own PR, in this order. Part 1 doesn't depend on GitHub access.

## Part 1: PRs replace Links; Git branch goes

### Data

- New table `release_pull_request`: `id`, `release_id` (FK, cascade), `owner` (text), `repo` (text), `number` (int > 0), `url` (text, the canonical `https://github.com/{owner}/{repo}/pull/{number}`), `added_by` (FK user), `created_at` (timestamptz). Unique on `(release_id, lower(owner), lower(repo), number)`. Part 2 adds the status columns.
- **Migration (new revision):** create the table; copy every `release_link` whose URL parses as a GitHub PR into it (owner, repo and number from the URL; `created_at` kept from the link; `added_by` is the release's creator, since links didn't record who added them; the link's label is dropped, as the repo and number replace it; duplicates within a release are skipped). `release_link` stays as it is, unused by the app.
- **Git branch:** it leaves every API shape that carries it, the releases list's `ReleaseSummaryOut` included, and the app stops reading and writing it. The column itself stays in 0015 and is dropped by a later revision (decided at final review: migrations run before the new instance takes over, and the old one still selects `git_branch`, so dropping it in 0015 would fail release queries for the length of the switchover). Values are lost when that later revision runs; in dev 1 of 23 releases had one. Before that, it's worth a read-only count of non-empty values in production (`select count(*) from release where git_branch <> ''`) so the loss is known.

### URL rule

Accepted: `https://github.com/{owner}/{repo}/pull/{number}`, optionally with `http`, a `www.`, a trailing slash, or a trailing path, query or fragment (`/files`, `/commits`, `#issuecomment-1`), which are dropped. Owner and repo follow GitHub's characters (letters, digits, `-`, `_`, `.`); number is a positive integer. Stored as the canonical URL. Anything else: 422, field `url`, code `url_invalid`, message "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>." The same PR (case-insensitive owner and repo) already on the release: 422, field `url`, code `pull_request_duplicate`, "This PR is already on the release." At most 20 PRs per release (`too_many_pull_requests`, "A release can have at most 20 PRs.").

### API

Replaces the links routes (`/api/v1/releases/{version}/links…`):
- `POST /api/v1/releases/{version}/pull-requests` `{url}` → 201 the PR.
- `PATCH /api/v1/releases/{version}/pull-requests/{id}` `{url}` → the PR. A changed URL resets its Part 2 status.
- `DELETE /api/v1/releases/{version}/pull-requests/{id}` → 204.
- `ReleaseOut.pull_requests: [{id, owner, repo, number, url}]` in creation order.
- **Concurrency (decided at review):** exactly as links today. PRs have no `row_version` of their own and the requests carry none; each write locks the release and bumps its `row_version` and `updated_at` (corrected while planning: link requests never carried a `row_version`). `links` and `git_branch` leave `ReleaseOut`, the create and update requests, and the OpenAPI schema.

Same rules as the link routes today: the release permission used for links, `release_read_only` on completed and cancelled releases, one audit event per change (`release.pull_request_added`, `…_updated`, `…_removed`, with `owner/repo#number`), none on a no-op. All three join `MUTATING_ROUTES`. Old `release.link_*` and `git_branch` audit events still read correctly in the audit log and History.

### Release page

- Overview's side column: "PRs" where "Links" was. Empty state "No PRs yet."
- Each row: the GitHub mark (Octicons `mark-github`, 16px, muted, aria-hidden) before the name; the name "Litmos_Core #11057" is a link in the entry link style, opening the PR in a new tab (`rel="noopener noreferrer"`); the owner ("litmoscorp") beneath in caption muted.
- Edit mode: each row has Edit and Remove; Add PR at the foot. The form has one field, "Pull request link" (`type="url"`), hint "Paste the PR from GitHub, like github.com/litmoscorp/Litmos_Core/pull/11057." Edit opens the form under its row on stone, filled in. Held captions and focus work as Links do today.
- Git branch leaves the release head, Edit release (Release owner and Summary remain) and Create release (Version and Release owner side by side).

## Part 2: the merge check

### Settings (Admin › System Settings, Administrators only)

Stored in the database, in a new single-row table `github_settings`: `token_ciphertext` (nullable), `token_login` (the GitHub login it reads as, from `GET /user`), `token_set_by`, `token_set_at`, `token_failed_at` (nullable), `recheck_minutes` (int, default 2, 1–60), `row_version`.

- **Encryption:** the token is encrypted with Fernet (`cryptography`, new backend dependency), using a key derived from `SECRET_KEY` with HKDF-SHA256 and a fixed `info` of `release-manager/github-token`. If `SECRET_KEY` changes, the stored token can't be decrypted: the settings page says "The GitHub token can't be read. Enter it again." and checks stop, rather than erroring.
- **Never returned:** the API returns `{token_set, token_login, token_set_by, token_set_at, token_failed_at, recheck_minutes, row_version}`, never the token or its ciphertext. The token is never logged; it travels to GitHub only in the `Authorization` header.
- **Routes:** `PUT /api/v1/system-settings/github/token` `{token}` validates it against GitHub `GET /user` before saving (401 from GitHub → 422 `token_invalid`, "GitHub didn't accept this token."; GitHub unreachable → 502 `github_unavailable`). `DELETE …/github/token` removes it. `POST …/github/test` re-checks the saved token and reports the login. `PATCH …/github` `{recheck_minutes, row_version}`. Audit events `github.token_set`, `github.token_removed`, `github.settings_updated` (the interval), with no token value; `MUTATING_ROUTES` updated. The test route writes no audit event.
- **Page:** a "GitHub" section under Email:
  ```
  GitHub
    Token        Set by Sam Okafor on 18 Dec · reads as mmer2
                 [Test]  [Replace]  [Remove]
    Re-check PRs every   [ 2 ] minutes          [Save]
  ```
  With no token: "Not set up. PRs show no merge status until a token is added.", and a password-type field with Save. The hint names the scope needed: "A fine-grained token with read-only access to Pull requests on the repos your releases use."

### Status

`release_pull_request` gains `status` (`open`, `merged`, `closed`, `unknown`, nullable until first checked), `status_checked_at`, `merged_at`.

From GitHub `GET /repos/{owner}/{repo}/pulls/{number}`: `merged: true` → `merged`; `state: open` → `open`; closed and not merged → `closed`; 404, or a 403 that isn't a rate limit → `unknown` ("Can't check"). A rate limit (403 or 429 with `x-ratelimit-remaining: 0` or `retry-after`), 5xx and timeouts leave the stored status untouched and log a warning without the token.

**A token that stops working (decided at review).** A 401 from GitHub during a check means the token expired or was revoked. The check records `token_failed_at` on `github_settings` and stops: no further checks until a token is saved or Test succeeds. The settings page shows "The GitHub token stopped working on 18 Dec. Enter a new one." in place of the set line. On the release page the PRs panel keeps the last-known pills and adds one caption-muted line under the list: "Merge status isn't updating: the GitHub token needs replacing." An undecryptable token (a changed `SECRET_KEY`) is treated the same way.

### When checks run

- When `GET /api/v1/releases/{version}` is served, the server picks the release's PRs that are due: not `merged`, and never checked or checked more than `recheck_minutes` ago. It answers with the stored status at once, then checks the due PRs in a FastAPI background task.
- Nothing is checked when no token is set, or when the release is completed or cancelled.
- Concurrency: the task claims each PR with a conditional update of `status_checked_at`, so two page views don't both call GitHub for the same PR.
- The background check never touches the release's `row_version` or `updated_at` (decided at review), so a PR merging mid-release never makes an open Edit release form stale.
- A status change is written with an audit event `release.pull_request_status_changed` (`{pull_request: "owner/repo#n", from, to}`) with no actor, and History and the audit log read it as "Litmos_Core #11057 merged" by "GitHub check" (this event's actor-less rendering; other actor-less events keep today's wording). This is the one write outside a route; it's exempt from `MUTATING_ROUTES` by being a background task, and gets its own test.
- The release page already refreshes every 5 seconds while live (30 seconds on the list), so a new status appears on the next refresh.

### Display

At the right of each PR row, a Status Pill with its word: **Merged** (success tone, with the authored 12px check before the word), **Open** (neutral), **Closed** (warning: closed without merging), **Can't check** (quiet; tooltip "GitHub couldn't find this PR, or the token can't see it."). No pill before the first check or while no token is set. The pill is part of the row's accessible name only through its text.

## Constraints

- AGENTS.md rules throughout: sessions on every route, server-side permissions, one audit event per mutating route, `row_version`, new Alembic revisions only, regenerated `openapi.json` and `schema.ts`, the error envelope, `-W error` tests (close every HTTP response from GitHub).
- GitHub calls use the standard library (`urllib.request`), a 10-second timeout, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, and a `User-Agent` naming the app only.
- Committed tests and docs use placeholder owners and people (`example-org/example-repo`, `sam.okafor`).

## Left to the builder

- Component structure, the exact claim query, and how the background task gets its own DB session.
- Copy not fixed above, within DESIGN.md's voice.
- Whether Part 1's PR form reuses the Links form code or replaces it.
