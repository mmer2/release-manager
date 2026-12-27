# Lock a release once it is ready

Status: awaiting approval, 2026-12-27

## Why

Mark ready says "this release is prepared", and the ready email lists its destinations and components. Today everything can still be changed afterwards, so the email and the runbook people agreed on can quietly stop being true. The user wants Ready to mean the plan is settled: to change it, move the release back to Planning.

This replaces the "Contents are not frozen once Ready" non-goal in `2026-12-26-release-ready-status-design.md`.

## Goals

- From Ready onwards the plan can't be changed. The server enforces it, and the edit buttons are not shown.
- One way to change it: Back to planning, which now also works while a release is In progress.
- Release night isn't blocked: a forgotten step can be added and a pipeline link fixed without leaving In progress.

## Non-goals

- No new status, permission or approval, and no database change.
- No per-destination locking.
- Release emails keep their triggers. Going back to planning and marking ready again sends both emails.

## Anti-goals

- Recording steps, notes, completing and cancelling get no slower.
- Nobody is left guessing why the edit buttons have gone.

## Approaches

- **A. Lock from Ready onwards, with two exceptions while In progress (chosen).** The plan stays settled through the night, and the two likeliest fixes stay quick.
- B. Lock Ready only. Smallest change, but the first recorded step moves a release to In progress, so one tick would unlock everything.
- C. Lock Ready and In progress completely. Simplest rule, but a forgotten step would mean pausing the release and emailing everyone.

The user picked A on 2026-12-27.

## Design

### What can change when

| | Planning | Ready | In progress |
|---|---|---|---|
| Release details (summary, owner, branch) | Yes | No | No |
| PRs: add, change, remove | Yes | No | No |
| Destinations and planned dates | Yes | No | No |
| Components and where they go | Yes | No | No |
| Steps: edit text, remove, reorder | Yes | No | No |
| Add a one-off step | Yes | No | Yes |
| Change a Deploy step's pipeline link | Yes | No | Yes |
| Record steps | No | Yes | Yes |
| Step notes | Yes | Yes | Yes |
| Cancel | Yes | Yes | Yes |

Who may do each is unchanged. Completed and Cancelled stay read-only. PRs found on GitHub, and their merge status, keep updating by themselves: a late PR should be seen.

### Status moves

- **Back to planning** works from Ready and from In progress, for people who manage releases. Recorded steps, notes and times are kept. No step can be recorded until the release is marked ready again.
- **Mark ready** goes to In progress when any step has already been recorded, otherwise to Ready. Without this, a release whose steps were all done before the pause could never be completed.
- The existing guards stay: in Planning, a step that has started, its component and its destination still can't be removed.

### Server

- Every plan write above is refused outside Planning with 409 `release_locked`: "This release is ready. Move it back to planning to change it." ("in progress" when it is). Completed and Cancelled keep `release_read_only`.
- Adding a one-off step is refused in Ready and allowed In progress.
- The step edit is refused in Ready. While In progress it accepts only a pipeline link; a changed title, instructions or notes is refused. Notes keep their own route.
- The check runs under the release lock, before the stale `row_version` check. A refused write changes nothing and writes no audit event.
- No new audit events: the two moves keep theirs, with the statuses they really moved between.
- The ready email's status pill says In progress when that is where the release went.

### Release page

- **Ready and In progress:** Edit release and the Edit buttons on Components, Destinations and PRs are not shown. Back to planning is, in both.
- **Why:** one muted line under the release's facts, for people who could otherwise edit. To those who manage releases: "This release is ready. Move it back to planning to change it." To Contributors: "This release is ready. A Release Admin can move it back to planning to change it." While In progress it opens "This release is in progress."
- **Back to planning, from Ready:** acts at once, as today.
- **Back to planning, from In progress:** opens an inline panel first, as it stops other people's work: "Steps can't be recorded until this release is marked ready again. Steps already recorded are kept." Buttons: "Back to planning" and a quiet "Not yet".
- **Runbook, Ready:** no Edit runbook.
- **Runbook, In progress:** Edit runbook stays for people who can add steps, offering only Add step and, on Azure DevOps Deploy steps for people who manage releases, Edit with the pipeline link alone. No handles, Remove or text fields.
- **Runbook, back in Planning:** the existing caption, "Steps can be recorded once this release is marked ready."
- **Cancel release** stays at the foot of Overview.
- A page open when the status changes drops its edit controls and forms on the next refresh. A write sent before that gets the server's message.

### Existing releases

Ready and In progress releases become locked as soon as this deploys. Nothing in them changes, and Back to planning opens them again.

### Documents

PRODUCT.md (what Ready means), DESIGN.md (page head, edit mode, runbook), and a note in the Ready status spec pointing here.

## Testing

- Backend: every plan write against Ready and In progress, with nothing written or audited; the two exceptions; a mixed step edit; both moves from each status; completing after a pause; the ready email's pill; roles.
- Frontend: which controls and which line show for each status and role, the In progress panel, the runbook's limited edit mode, focus and announcements.
- End to end: a release locked at Ready, reopened, changed, marked ready and completed, with a one-off step added while In progress.

## Calls made while writing

Not discussed: Mark ready returning a started release to In progress, the confirm panel when moving back from In progress, the wording of the lines, and that a one-off step added while In progress can't then be edited or removed (skip it instead, or move back to planning).
