# Status pills and lighter table type, across the app

## Why

On `/releases` the type reads too bold and every status looks the same: the version, the status and the destination codes are all semibold, the column headers too, and "Planning", "In progress", "Completed" and "Cancelled" are the same ink word. The user wants the fix applied consistently: every page's tables share one type treatment, and every status in the app reads in one pill family.

## Goals

- **One status pill family.** A shared `StatusPill` with six tones, the runbook step pill's look (24px tall, fully rounded, label type 13px/500, one minimum width) and its colour pairs:

  | Tone | Colours | Used for |
  |---|---|---|
  | current | ink on brand yellow | release In progress, destination In progress |
  | success | Success Green on success-tint | release Completed, destination Done, admin Active |
  | danger | danger on danger-tint | destination "A step failed" |
  | warning | warning on warning-tint | user "Locked until …" |
  | neutral | muted on panel, hairline outline | release Planning, destination Not started |
  | quiet | muted on stone-deep | release Cancelled, admin Archived, user Deactivated |

- **Where pills replace words:** the releases list, the release page head, the release page Overview's destination rows, and the admin tables (Users, Components, Destinations). The pill is the word: screen readers hear the same text.
- **One table type treatment** for all four data tables: headers 500 (from 600), the row's name column 500 (the release version drops from 600; it stays underlined as the row's link), destination codes 500 (from 600).

## Non-goals

- The runbook step pills keep their own fixed-width rules (they line up in a column with the stamp); they already match these colours.
- The runbook tabs' destination progress tokens ("EU 3/20") are unchanged.
- No API change.

## Anti-goals

- No dots, icons or row tints. Colour lives only in the pill, and the word always says it.
- Yellow stays "current" only (the Stage-Light Rule): it marks In progress and nothing else.

## Approaches

Shown side by side in the app's own styles (brainstorm demo, 2026-12-10) for the releases list:

- **A. Pills, like the runbook** (chosen). Strongest at-a-glance read, consistent with the runbook's step pills.
- B. Coloured words, In progress with the yellow "current" underline. Quietest.
- C. Only In progress gets a pill; the rest coloured words.

The user picked A, then asked for the same font and styling on every page, admin statuses included, with Active green like Completed.

## Design

- `frontend/src/app/StatusPill.tsx`: `StatusPill({ tone, children, className? })` renders `<span class="status-pill {className}" data-tone={tone}>`. `PillTone = "current" | "success" | "danger" | "warning" | "neutral" | "quiet"`.
- `.status-pill` in `base.css`: `min-width: var(--pill-width)` (grows for longer words such as "Locked until 18:30"), `height: var(--pill-height)`, padding 0 12px, `--text-sm`, 500, `--radius-pill`, tone rules by `[data-tone]`.
- Tone maps live beside each label map: `RELEASE_STATUS_TONE` next to `STATUS_LABEL` (`releases/api.ts`), `DESTINATION_STATUS_TONE` next to `DESTINATION_STATUS_LABEL` (`DestinationProgress.tsx`); the admin pages map inline (Active / Archived / Deactivated / Locked).
- Release page head keeps its `release-status` class on the pill (the e2e specs locate it by that class); the faint "read-only" colour goes, since the pill's tone already says Completed or Cancelled.
- Users: "Temporary password" stays the small muted note beside the Active pill.
- Cancelled and deactivated rows keep their faint, greyscale row treatment.
- Remove CSS that no longer has a user: `.status`, `.status-off`, `.status-locked`, the `.release-status` colour rules, `.destination-status` colour rules.
- DESIGN.md: one Status Pill component entry; the "Don't use coloured status pills or dots per row; status is words." rule becomes "Status is a pill from the one family, the word always inside it; no dots or row tints."; table header and name weights updated; releases list and admin table paragraphs updated.
