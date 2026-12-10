# Releases list: destinations as codes only

## Why

The Destinations column on `/releases` reads as busy. Each destination is a progress token with a planned date ("EU 18/18 ✓ 10 Dec  US 7/20 11 Dec  AU 4/19 ⚠ 11 Dec"), so a three-region release puts a dozen pieces in one cell and often wraps. The list is for a quick read of four things per release: the version, who owns it, its status, and which regions it goes to. Progress and dates are already on the release page (Overview's destination list and each runbook tab).

## Goals

- The cell lists the release's destination codes only, in the release's destination order: "EU  US  AU".
- Nothing else on the row changes: Version, Status, Owner, Destinations, Created.

## Non-goals

- No change to the release page, its runbook tabs, or `DestinationProgress` (still used there).
- No API change. `GET /releases` keeps returning counts, status and planned dates per destination; trimming the payload is a separate decision.

## Anti-goals

- Don't add marks, colour or tints per region to stand in for the removed progress. Status stays one word in the Status column.

## Approaches

Shown side by side in the app's own styles (brainstorm demo, 2026-12-10):

- **A. Codes only** (chosen). Quietest; answers "where does it go". A lagging or failed region is not visible from the list; the release page shows it.
- B. Codes plus a check when a region is done and a warning when a step failed. Flags problems from the list, but adds marks back into the cell.
- C. Codes only, finished regions in ink and the rest faint, a failed one red. No marks, but it relies on colour and contrast alone, which is weak for accessibility.

The user picked A.

## Design

- `DestinationsCell` in `frontend/src/releases/ReleasesPage.tsx` renders a list named "Destinations" with one item per destination holding its code, styled as the existing `.progress-code` (600, 0.04em tracking), laid out by the existing `.progress-list` (wraps 4px by 16px, though three or four codes now fit on one line).
- Screen readers hear the list of codes, the same as what is shown; no hidden progress words.
- "No destinations" stays as it is, in faint.
- Remove the now-unused `.progress-date` rule from `base.css` and the `DestinationProgress` import from `ReleasesPage.tsx`.
- Update the releases list paragraph in DESIGN.md: the column lists the destination codes; progress and planned dates live on the release page.
- Tests: rewrite the "per-destination progress and planned dates" test in `ReleasesPage.test.tsx` to assert codes only, with no counts or dates in the cell. E2E specs don't assert this cell's content.
