# Automated PR detection: design

Agreed in conversation on 2026-12-22. Builds on `2026-12-18-release-prs-and-merge-check-design.md` (PRs on a release, the GitHub token, the merge check).

## Intent

Today every PR on a release is pasted in by hand. Each release ships from a branch named after it (`2701`) in every repo the release touches, and the components on the release say which repos those are. So the app can find the PRs itself: give each component its GitHub repository, and a release looks in the repos of its components for PRs from its branch. Some repos belong to no component (a secrets repo every release may touch): an Administrator lists those once, and every release looks there too. Found PRs appear in the release's PRs section with the same merge status pills as hand-added ones.

## Goals

- A component can name one GitHub repository (`owner/repo`). Several components can share one.
- A release finds the PRs whose head branch is exactly its branch, in every distinct repo of its components, and keeps looking until it is completed or cancelled (branches and PRs often appear after the release is created).
- An Administrator keeps a list of repos every release checks ("Always check"), for standalone repos like a secrets repo. Exact branch matching makes this safe: a release whose branch isn't in that repo finds nothing.
- A release has a branch, defaulting to its version, that a manager can change for the odd release that ships from a differently named branch.
- An Administrator turns the feature on or off: "Automated PR detection" in System Settings › GitHub.

## Non-goals

- Branch patterns (`release/{version}`) in settings or per component. The per-release branch covers the exceptions.
- More than one repository per component.
- Gating anything on detected PRs. As with the merge check, status is shown, not enforced.
- Webhooks, GitHub Apps, GitHub Enterprise Server, PRs from forks (the head filter is `{owner}:{branch}` on the repo's own owner).
- Restoring a dismissed PR from a list. Adding it again by hand is the way back.

## Anti-goals

- A detected PR the user removed coming back on the next check.
- A PR dropping off the release while another component that uses its repo is still on it, or while the repo is on the Always check list.
- Hand-added PRs being removed or changed by detection, ever.
- A slow or down GitHub slowing the release page (same as the merge check: answer from stored data, work in a background task).
- A repo silently showing nothing because the token can't see it.

## Approaches considered

**When to look** (agreed): (1) once, when a component is added: misses PRs opened later; (2) on the merge check's schedule, when the release is viewed and the last look is older than the re-check interval, until the release is read-only *(chosen)*; (3) webhooks: ruled out by the earlier design.

**Repos that belong to no component** (the user chose 1): (1) an Always check list in System Settings that every release looks in; (2) extra repos added to each release by hand: precise, but a manual step every release, which is what this feature removes; (3) a stand-in component carrying the repo: works today, but it gets a runbook and shows on the release as something deployed, which misleads on release night.

**Which branch** (the user chose 1): (1) a branch field on each release, defaulting to the version; (2) one pattern for everyone in System Settings; (3) a pattern per component. 1 keeps exact matching, costs nothing by default, and allows a one-off exception.

## Data (one new Alembic revision, 0019)

- `component.github_repo`: text, `""` meaning none (matching `description` and `team`). Stored as `owner/repo` as entered after validation; compared case-insensitively.
- `release.branch`: `varchar(255)` not null. The migration adds it and backfills every existing release with its `version`; create sets it to the version when not given. (Not the old `git_branch`: that column is gone, 0017, and this one has a default and a purpose.)
- `release_pull_request` gains `source` (`manual` | `detected`, not null, server default `manual` so existing rows are manual). `added_by` becomes nullable: null for detected PRs (a check constraint: `source = 'manual'` ⇒ `added_by is not null`).
- New `release_repo_scan`: `release_id` (FK, cascade), `repo_key` (lowercased `owner/repo`), `owner`, `repo`, `scanned_at` (timestamptz, nullable until first look), `result` (`ok` | `unknown`, nullable), `branch` (the branch the last look used), `limit_reached` (bool, default false). Primary key `(release_id, repo_key)`. One row per distinct repo the release has looked in; it is the claim and the "Can't check" record.
- New `release_pull_request_dismissal`: `release_id` (FK, cascade), `ref_key` (same format as `release_pull_request.ref_key`), `dismissed_by`, `dismissed_at`. Primary key `(release_id, ref_key)`.

## Settings

`github_settings.pr_detection_enabled` bool, default false, and `github_settings.always_check_repos` (`text[]`, not null, default empty; each `owner/repo`, at most 20), both in the same revision. Both edited through the existing `PATCH /api/v1/system-settings/github` with `row_version`; its audit event `github.settings_updated` carries the change (the list as `{from, to}`). Each entry is validated like a component repository (`github_repo_invalid`, field `always_check_repos`); case-insensitive duplicates collapse to the first; more than 20: 422 `too_many_repos`, "At most 20 repositories." On the page, under the re-check interval:

```
GitHub
  Token        Set by Sam Okafor on 18 Dec · reads as sam-okafor
  Re-check PRs every   [ 2 ] minutes
  [x] Automated PR detection
      Find each release's PRs in the GitHub repositories of its components.
  Always check   example-org/secrets            [Remove]
                 [ owner/repo            ] [Add]
                 Repositories every release looks in, as well as its components'.
                                                     [Save]
```

Detection runs only when it's on and the merge check state is `on` (a token is set and working). Turning it off stops new looks and reconciles; detected PRs already on releases stay as they are and keep their status checks.

## Component repository (catalogue)

- New optional field "GitHub repository" on create and edit component, hint "Like example-org/example-repo. Releases with this component look here for their PRs."
- Accepted: `owner/repo` with GitHub's characters (letters, digits, `-`, `_`, `.`), or a pasted `https://github.com/owner/repo` URL (with optional `www.`, trailing slash, `.git`), stored as `owner/repo`. Anything else: 422, field `github_repo`, code `github_repo_invalid`, "Enter a GitHub repository, like example-org/example-repo."
- Not checked against GitHub on save (the token may not be set yet; a repo it can't see shows on the release as "Can't check").
- Shown in the components catalogue list as a muted caption, and in the component's detail.
- Changing a component's repo takes effect on each open release's next look (see Reconcile).

## Release branch

- Release head and Edit release show "Branch" with the value; Create release doesn't ask (it's the version). Edit release has a "Branch" field, hint "Releases look for PRs from this branch. Usually the version."
- Validation: 1 to 255 characters, Git ref rules simplified: no spaces, no `..`, no leading `-` or `/`, no trailing `/` or `.lock`, none of `~^:?*[\`; else 422 field `branch`, code `branch_invalid`, "Enter a Git branch name, like 2701."
- Part of `PATCH /api/v1/releases/{version}` (`row_version` as today; audit `release.updated` with the change). `ReleaseOut` and `ReleaseSummaryOut` gain `branch`.
- Changing the branch: in the same transaction, every **detected** PR on the release is deleted (they belong to the old branch) and `release_repo_scan.scanned_at` is reset so the next view looks again. Dismissals stay. The single `release.updated` event lists the PRs it removed (`changes.branch = {from, to}`, `changes.detected_pull_requests_removed = ["owner/repo#n", …]`), so the route still writes exactly one event.

## Detection

### When

When `GET /api/v1/releases/{version}` is served, alongside the due merge checks: if detection is on, the merge check is `on`, and the release isn't read-only, the server works out the release's **wanted repos** (distinct, case-insensitive `github_repo` of its components, excluding `""`; archived components on the release still count) plus the Always check repos, and which are **due** (no scan row, `scanned_at` null, older than `recheck_minutes`, or `branch` differs from the release's). It answers from stored data, then runs one background task that reconciles and looks in the due repos. Same claim pattern as the merge check: a conditional update of `scanned_at` on the scan row (inserted on conflict do nothing first), so two views don't both look; no transaction held open across a GitHub call; the release locked and re-read before writing.

### Look

`GET /repos/{owner}/{repo}/pulls?head={owner}:{branch}&state=all&per_page=100` (a new `GitHubClient.pulls_for_branch`). Outcomes:

- 200: for each PR in the answer, if its `ref_key` isn't already on the release and isn't dismissed, insert it as `source = detected`, `added_by` null, URL canonical, status taken from the same answer (`merged_at` set → `merged`; `state` open → `open`; else `closed`) with `status_checked_at = now`, so it shows a pill at once. Scan `result = ok`.
- 404, or a 403 that isn't a rate limit: scan `result = unknown`.
- 401: the token failed; record `token_failed_at` as the merge check does and stop.
- Rate limit, 5xx, timeout: log a warning (no token), leave the scan as claimed, stop; the next view after the interval tries again.

A PR already on the release by hand stays manual. A hand-added PR that detection would also find is not duplicated (unique `ref_key`).

The 20-PR limit holds: when the release is full, further found PRs are skipped and a warning is logged with the release and repo; the PRs section shows a caption "Some PRs weren't added: a release can have at most 20 PRs." while any scan row records `limit_reached` (a bool on `release_repo_scan`, cleared on the next look that adds all it found).

### Reconcile (no GitHub call)

At the start of the same task, under the release lock: every **detected** PR whose repo (case-insensitive) is no longer in the wanted repos (from neither a component on the release nor the Always check list) is deleted, and scan rows for repos no longer wanted are deleted. So removing one of two components that share a repo keeps its PRs; removing the last one, or clearing or changing the component's repo in the catalogue, or taking a repo off the Always check list (when no component on the release uses it), drops them on the next view (the 5-second live refresh shows it). Detected PRs are never deleted for being closed or merged.

### Audit

Actor-less, like the status change, read as "GitHub check" in History and the audit log:
- `release.pull_request_detected` `{pull_request: "owner/repo#n", branch, status}` per PR added. History reads "Found example-repo #12 on branch 2701".
- `release.pull_request_dropped` `{pull_request, reason: "repo_not_on_release"}` per PR reconcile deletes. History reads "Dropped example-repo #12: the release no longer checks example-org/example-repo".
These are background writes, exempt from `MUTATING_ROUTES` like the status change, each with its own test.

## Removing a detected PR

`DELETE /api/v1/releases/{version}/pull-requests/{id}` on a detected PR deletes it and inserts a dismissal for its `ref_key`, in one transaction, with the existing single audit event `release.pull_request_removed` plus `changes.dismissed = true`. Adding that PR again by hand (`POST …/pull-requests`) deletes the dismissal in the same transaction. `PATCH` on a detected PR is refused: 409 code `pull_request_detected`, "This PR was found on GitHub and can't be edited. Remove it instead." (The UI shows no Edit for detected rows.)

## Release page

- PR rows as today. A detected row's caption reads "example-org · found on GitHub" in place of just the owner; hand-added rows unchanged. Edit mode: detected rows have Remove only; its confirmation text says it won't be added again.
- Under the list, one caption-muted line per repo whose last look was `unknown`: "Can't check example-org/example-repo: GitHub couldn't find it, or the token can't see it."
- A detected PR from an Always check repo looks like any other detected PR. Always check repos appear only in "Can't check" lines, never as a list of their own.
- The existing "Merge status isn't updating: the GitHub token needs replacing." line covers detection too when the token has failed.
- `ReleaseOut.pull_requests[]` gains `source`; `ReleaseOut` gains `pr_detection: {enabled: bool, repos: [{owner, repo, result, scanned_at, always_check}], limit_reached: bool}` (`enabled` reflects the setting and token state).
- Empty state when detection is on and repos are wanted but nothing found yet: "No PRs from branch 2701 yet." Otherwise "No PRs yet." as today.

## Constraints

- AGENTS.md rules: session on every route, server-side permissions, one audit event per mutating route (background writes exempt and tested), `row_version` on release and settings edits, a new Alembic revision with a safe backfill, regenerated `openapi.json` and `schema.ts`, the error envelope, `-W error` tests (close every GitHub response), placeholder names (`example-org/example-repo`, `sam.okafor`).
- Permissions: component repo — `MANAGE_CATALOGUE`; release branch — `MANAGE_RELEASES` (as Edit release); detection toggle and Always check list — `MANAGE_SYSTEM`; removing a detected PR — the existing PR permission (`MANAGE_RELEASES`).
- Read-only releases: no looks, no reconcile, and the branch can't change (`release_read_only`).
- GitHub calls as the merge check: standard library, 10-second timeout, the same headers.
- DESIGN.md: "Can't check" and "found on GitHub" are text, not colour or icon only; no new filled buttons.

## Delivery

Two PRs, in order:
1. **Data and inputs:** migration 0019, component GitHub repository, release branch field (with detected-PR deletion wired but inert), settings toggle and Always check list. Shippable alone; nothing is detected yet.
2. **Detection:** the look, reconcile, dismissals, audit events, release page changes.

## Left to the builder

- Module layout (a `pr_detection` service beside `pull_request_checks` is the expected shape) and whether the merge check and detection share one background task per view.
- The exact claim and reconcile queries, and whether scan rows are inserted lazily or on component add.
- Copy not fixed above, within DESIGN.md's voice.
- Pagination beyond 100 PRs per branch: not expected; log if `Link: next` is present and ignore the rest.
