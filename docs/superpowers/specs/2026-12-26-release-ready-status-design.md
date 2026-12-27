# Ready status: a gate before the runbook

Status: approved 2026-12-26

## Why

A new release is in Planning, and anyone who can record steps can tick its runbook straight away. The first tick also moves the release to In progress, so a stray click starts it. Nothing says "this release is prepared and can be worked on". The user wants that point to be explicit.

## Goals

- A release has a **Ready** status between Planning and In progress, set by a person.
- No runbook step can be recorded while a release is in Planning. The server enforces it.
- The release's history shows who marked it ready and when.

## Non-goals

- No sign-off by several people, and no required checks. One person who manages releases declares it ready.
- Readiness is for the whole release, not each destination.
- No notifications, and no change to how a release completes.
- Contents are not frozen once Ready. (Replaced on 2026-12-27: see `2026-12-27-lock-ready-releases-design.md`. A ready release is locked, and an in progress one can also go back to planning.)

## Anti-goals

- Release night gets no slower: once a release is Ready, ticking works exactly as today.
- Preparing the runbook in Planning (reading it, adding, editing and ordering steps, notes, pipeline links) is not blocked.

## Approaches

- **A. A Ready status (chosen).** Planning → Ready → In progress → Completed. "Prepared" and "happening now" read differently, at the cost of one more click per release.
- B. A Start release button from Planning to In progress. Smallest change, but a release prepared for Thursday looks the same as one running now.
- C. Unlock each destination on its planned date. No click, but dates are optional, can slip, and don't mean the release is prepared.
- D. Warn on ticking in Planning. Catches a stray click but isn't a gate.

The user picked A on 2026-12-26 and confirmed that nobody records steps early, so the whole runbook is held rather than only the Deploy steps onward.

## Design

### Status moves

| From | To | How | Who |
|---|---|---|---|
| Planning | Ready | Mark ready | `manage_releases` (Administrator, Release Admin) |
| Ready | Planning | Back to planning | `manage_releases` |
| Ready | In progress | first step recorded, automatic as today | `update_steps` |

- Planning no longer moves to In progress. Recording a step in Planning is refused with 409 `release_in_planning`: "Steps can be recorded once this release is marked ready."
- Back to planning works only from Ready. Once a step is recorded the release is In progress, and undoing that step doesn't bring Ready back (as today with Planning).
- Cancel works from Ready. A Ready release is not read-only.
- Reopen is unchanged: In progress if any step has run, otherwise Planning, so a reopened release that never started must be marked ready again.

### Server

- `POST /releases/{version}/ready` and `POST /releases/{version}/planning`, each taking `row_version`. A stale one gets 409 `stale_row_version`, a completed or cancelled release 409 `release_read_only`, any other wrong starting status 409 `invalid_transition`. Both bump `row_version`, under the release lock.
- One audit event each: `release.marked_ready` and `release.returned_to_planning`, with the status change. History reads "Release 2523 marked ready" and "Release 2523 moved back to planning".
- A new migration widens the release status check to allow `ready`. No rows change. The downgrade moves Ready releases to Planning before narrowing the check.
- The previous app version can't read `ready`. Rolling back the app after a release has been marked ready needs the downgrade first.

### Release page

- **Planning, people who manage releases:** the page head has a filled "Mark ready" beside the quiet "Edit release". It waits, with the usual caption, while the Edit release form has unsaved changes.
- **Mark ready** acts at once when there is nothing to flag. Otherwise a panel opens under the head listing what applies, with "Mark ready" and a quiet "Not yet":
  - "No components have been added."
  - "No destinations have been added."
  - "2 PRs aren't merged." Counts only PRs GitHub reports as not merged; an unknown status isn't counted.
- **Ready, people who manage releases:** a quiet "Back to planning". No reason is asked.
- Both announce the result in the page's notice line, and focus lands on the page title.
- **Runbook in Planning:** one caption at the top of the runbook, for everyone who can record steps: "Steps can be recorded once this release is marked ready." Start, Done, Skip and Fail aren't shown. Notes stay available, so the permission to record a step and to write notes, one flag in the page today, is split.
- A page left open picks up the new status on its normal refresh.

### Status pill

Ready is ink text on white with an ink outline: Planning's pill, firmed up. Yellow stays for In progress, green for Completed. The same pill shows on the releases list.

### Existing releases

Releases in Planning when this deploys stay there and need marking ready once. In progress, Completed and Cancelled releases are unaffected.

### Documents

- PRODUCT.md: "There are no approval gates" becomes "There are no sign-offs: one person who manages releases marks a release ready, and its runbook can't be recorded until then."
- DESIGN.md: the Ready pill, Mark ready, and the runbook's Planning caption.

## Testing

- Backend: every allowed and refused move, roles, stale `row_version`, a step refused in Planning with nothing written, notes allowed in Planning, the first step from Ready starting the release, reopen, one audit event per move, and the migration both ways with a Ready release present.
- Frontend: who sees which button, the flag panel and its three lines, held while editing, the runbook in Planning with notes but no step buttons, focus and announcements.
- E2E: tests that tick a step on a new release mark it ready first, plus one run from create to In progress.

## Calls made while writing

These weren't discussed: the pill's look, no reason for Back to planning, the flag panel appearing only when there is something to flag, reopened releases returning to Planning, and hiding the step buttons rather than greying them on every row.
