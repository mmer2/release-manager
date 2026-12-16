# Release owner and a clearer create form: design

**Date:** 2026-12-06. **Parent spec:** `docs/superpowers/specs/2026-11-27-release-manager-design.md`. Builds on Slices 3–5 (create form from Slice 4 Task 8b; planned dates from Slice 4). A separate bug fix (runbook rows jumping when ticking Done) ships on its own and is not part of this design.

## 1. Intent

Three requests from the user (2026-12-06):

1. **The create-release form is cluttered.** Version, Git branch, Summary, Destinations and Components sit in one inline panel; headings are the only separation.
2. **Planned dates while adding destinations.** Today the create form only ticks destinations; a destination's planned date can only be set after the release is saved, by editing it on the release page.
3. **Release owner.** Every release has an owner: the engineer responsible for overseeing it — making sure the runbooks are correct and that PRs are reviewed and merged.

### Goals
- The create form reads as three clear parts: Details, Destinations, Components.
- A planned date can be entered beside each ticked destination in the create form.
- Every release has a required owner, chosen from active Admins and Release Admins, defaulting to the creator, changeable later, shown on the release page and the releases list.

### Non-goals
- The owner grants or restricts nothing (user decision: a named responsibility only). Any owner is already an Admin or Release Admin.
- Notifications to the owner; filtering the list by owner.
- Moving create to its own page.

### Anti-goals
- A release without an owner, including releases that existed before this change.
- A date typed for a destination that is silently dropped (e.g. untick then re-tick, or a validation error elsewhere in the form).
- The form getting harder to fill in quickly than it is today.

## 2. Decisions from the conversation

| Decision | Detail |
|---|---|
| Owner meaning | The engineer responsible for overseeing the release (runbooks correct, PRs reviewed and merged). |
| Required | Every release has one. |
| Default | The creating user is preselected; it can be changed before saving. |
| Who can be owner | Active users with role Admin or Release Admin. |
| Where shown | Releases list (new column) and the release page. |
| Changing it | Through the existing Edit release form, by anyone who can edit the release (`MANAGE_RELEASES`). **[call]** |
| Permissions | The owner grants nothing and restricts nothing. **[call, user agreed]** |
| Owner later ineligible | If the owner is deactivated or becomes a Contributor/Reader, the release still shows them. Editing the release then requires choosing an eligible owner. **[call, user agreed]** |
| History | Owner changes appear in History without usernames, e.g. "Release 2523 owner changed to Ana Ruiz" (display names are fine; the existing rule hides usernames). **[call, user agreed]** |
| Layout | Option B: three stacked panels on the releases page — Details (Version, Git branch, Release owner, Summary), Destinations (tick + planned date per row), Components — with the actions below. |

## 3. Approaches

- **Owner storage — chosen: a required `release.owner_id` FK to `user`.** Migration `0010` adds it, backfills every existing release with its `created_by` (only Admins/Release Admins can create releases, so every creator is a valid owner), then sets NOT NULL. Rejected: an optional column (breaks "every release has one").
- **Planned dates in the create request — chosen: replace `destination_ids: [id]` with `destinations: [{destination_id, planned_on?}]`.** One list, so a date can't drift from its destination. Rejected: a parallel `planned_dates` map (two lists that must agree). The frontend is the only client; API types regenerate.
- **Create layout — chosen: B, three stacked panels inline on the releases page.** Rejected: A (one panel with labelled bands — less separation than asked for), C (own page — bigger change, leaves the list).

## 4. Backend

- **Model/migration `0010`** (`down_revision="0009"`): `release.owner_id` (UUID FK `user.id`, `ON DELETE RESTRICT`), backfilled from `created_by`, then NOT NULL; index `ix_release_owner_id`. Downgrade drops it.
- **Eligibility rule** (domain, one place): a user is an eligible owner iff active and role in {admin, release_admin}.
- **Owner candidates:** `GET /api/v1/releases/owner-candidates` (`MANAGE_RELEASES`) → `[{id, display_name}]`, active Admins and Release Admins ordered by `lower(display_name)`. A new endpoint because `/users` is Admin-only and Release Admins create releases. **[call]**
- **Create** (`POST /api/v1/releases`):
  - gains `owner_id` (required). Ineligible or unknown → 422 on `owner_id`, `"Choose an active Admin or Release Admin."`
  - `destination_ids` is replaced by `destinations: [{destination_id, planned_on?: date}]`. Existing rules carry over unchanged (active destinations, no duplicates, component `destination_ids` must be among them, field paths `destinations.<i>.…`). `planned_on` follows the existing planned-date rules from the destination PATCH.
  - Field paths: `destinations.<i>.destination_id` (inactive/unknown; a duplicate errors on its second occurrence) and `destinations.<i>.planned_on`. Each component keeps `destination_ids` (catalogue destination ids) with the message reworded to "Choose destinations in this release." **[call]**
  - `planned_on`: any valid date, as the existing destination PATCH accepts (no past-date rule). **[call]**
  - Audit: `release.created` records `owner` as a display-name snapshot. `release.destination_added` gains `planned_on` (date or null) for destinations added with a date, at create time and via the existing add-destination route; History reads "Australia added to release 2523, planned for Dec 9" **[call]** Display names in audit payloads are snapshots and aren't rewritten if a user is renamed.
- **Update** (`PATCH /api/v1/releases/{version}`) gains optional `owner_id`; when sent it must be eligible (same message); audited in `release.updated` as an `owner` from/to diff (display names). Same `row_version` / stale handling as other edits.
- **Completed and cancelled releases stay read-only**, owner included: the owner is the record of who oversaw the release at the time. **[call]**
- **Ineligible current owner:** the Edit release form always sends `owner_id`; when the current owner is ineligible, the dropdown shows them as the current value marked "no longer eligible" and the form won't save until an eligible owner is chosen. This is the agreed "next edit requires an eligible owner". **[call]**
- **Migration backfill** copies `created_by` unconditionally, even where that user is now deactivated or demoted (allowed by the ineligible-owner rule). **[call]**
- **Read models:** `ReleaseOut.owner` and `ReleaseSummaryOut.owner` = `{id, display_name}` (`PersonOut`).

## 5. Frontend

All UI through Impeccable and DESIGN.md (no position numbers; calm; colour only for meaning).

- **Create form (B):**
  ```
  ┌ Details ───────────────────────────────────────────┐
  │ Version [2524]          Git branch [release/2524]   │
  │ Release owner [Priya Shah (you) ▾]                  │
  │ Summary [                                        ]  │
  └─────────────────────────────────────────────────────┘
  ┌ Destinations ── Each gets its own runbook. Add a planned date if you know it. ┐
  │ ☑ Australia (AU)          Planned [Dec 9   ]        │
  │ ☑ Europe (EU)             Planned [        ]        │
  │ ☐ United Kingdom (UK)                               │
  └─────────────────────────────────────────────────────┘
  ┌ Components ── Optional. ────────────────────────────┐
  │ Billing API · All destinations    [Destinations…]   │
  │ [Choose a component ▾] [Add]                        │
  └─────────────────────────────────────────────────────┘
  [Create release]  Cancel
  ```
  - The date field appears only for ticked destinations; unticking hides it but keeps the typed date in form state, so re-ticking restores it. Only ticked destinations' dates are sent.
  - The owner dropdown preselects the signed-in user (always eligible, since only Admins/Release Admins can create).
  - Errors land in the panel they belong to; focus moves to the first invalid field as today.
- **Release page:** owner shown in the page head near the status ("Owner: Priya Shah"). Edit release gains the owner dropdown; if the current owner is ineligible it's shown as the current value with a hint, and saving requires choosing an eligible one.
- **Releases list:** a new Owner column (display name).
- **History / audit log:** "Release 2523 created with Ana Ruiz as owner" and "Release 2523 owner changed to Ana Ruiz" (house style: release named, no trailing period)

## 6. Testing

- Backend: migration backfill (existing release gets `created_by` as owner; NOT NULL holds); create with owner and per-destination dates; ineligible owner (contributor, reader, inactive, unknown) → 422; update owner; owner kept when later ineligible; candidates endpoint ordering and permission (Contributor/Reader 403); field paths for destination errors under the new shape; audit payloads.
- Frontend: three panels render; owner defaults to the creator; date field per ticked destination, kept across untick/re-tick, not sent when unticked; errors in the right panel; release page shows owner; edit changes owner; list column; History sentences.
- E2E: update the create flow in `runbooks.spec.ts` / `release-night.spec.ts` for the new request shape and owner; one check that a planned date entered at create time shows on the release page.

## 7. Left to the builder

- Exact visual treatment of panels, date fields and the owner select (Impeccable, within DESIGN.md).
- Where exactly the owner sits in the release page head.
- Whether the date input is a native `type="date"` (existing planned-date control is the default to reuse).
