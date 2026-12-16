# Runbook step stamp column and night-only notes: design

## Intent

1. The step stamp ("19:28 · Michael Mereos") sits under the step title, mixed in with what the step is. The user wants what happened kept apart from what the step is: the left of the row says what the step is, and the right says what happened to it.
2. Step forms ask for both Instructions and Notes, but they are different things. Instructions are written ahead of time for the CloudOps engineer. Notes are what that engineer writes down on the night as they complete the step. Notes should only be written on the night, and doing so should be easy to find.

## Goals

- The stamp reads in its own column to the left of the status pill, lined up down the runbook like a log.
- Step forms (template and release add/edit) no longer have a Notes field.
- Anyone who can tick steps can add or edit a step's notes straight from the row.

## Non-goals

- No change to statuses, the pill, the actions, instructions, or the notes form itself.
- No API change: `notes_md` stays on the step endpoints and the notes endpoint.

## Approaches (decided with the user)

**Stamp placement.**
- **B. Its own column, left of the pill (chosen).** Times line up down the runbook, so it reads like a log. The title gets less width.
- **A. Under the pill.** Crowds the actions and wraps at narrow widths.
- **C. Inside the pill.** Long names make the pills uneven and break their column.

**Adding notes.**
- **B. "Add notes" / "Edit notes" text link on the row (chosen).** Easy to find on the night, doesn't slow down ticking, and hidden from readers.
- **A. Keep it in ⋯ only.** Hard to find.
- **C. Prompt on Done.** Natural, but adds a step to the one-click Done.

## Design

**Stamp column (release runbook rows only):**
- The row becomes body | stamp | pill | actions. The stamp column is a fixed 10rem, so stamps line up on every row. Time and name are on one line in caption-size muted text ("19:28 · Michael Mereos"), left-aligned in the column. A long name truncates with an ellipsis, and the full stamp is in a `title`.
- A not-started step shows the faint "—" there. The "—" no longer appears under the title.
- What stays under the title: the skip or fail reason, and "failed earlier, resolved". These are sentences, not stamps.
- Assistive tech: the status word stays as visually hidden text, read before the time.
- The template page has no stamp column (no statuses).
- At 48rem and below the stamp drops back under the title, as today.

**Notes:**
- Template `StepForm` and release `RunbookStepForm` (add and edit) lose the Notes field. They no longer send `notes_md`, so existing notes are untouched by edits. The template page drops its "Has notes" flag.
- Release step rows: after the instructions (or "Show instructions"), people who can tick steps on a writable release get a text link: "Add notes" when the step has none, "Edit notes" when it does. Existing notes still show above it in full under their caption. The link opens the existing notes form under the row, the same form ⋯ opened. "Edit notes" leaves the ⋯ menu, so there is one way in.
- When a finished row has both "Show instructions" and a notes link, they sit on one line, separated by 16px.
- Readers see notes but no link.

**DESIGN.md:** update the step row and Step Status paragraphs for the stamp column and the notes link.

## Tests

- The stamp renders in the stamp column (not under the title) for started steps, and "—" for not-started ones. The reason and "failed earlier, resolved" stay under the title.
- The template page has no stamp column.
- The step forms (template add/edit, release add/edit) have no Notes field and send no `notes_md`.
- The template page shows no "Has notes".
- "Add notes" appears for a step without notes and opens the notes form. "Edit notes" appears when notes exist. Neither appears for readers or on a read-only release. ⋯ no longer offers "Edit notes".

## Left to the builder (my calls)

- Column width 10rem, collapsing at 48rem (12rem left a gap that cut the stamp off from its pill).
- Removing "Edit notes" from ⋯ rather than keeping two ways in.
- Template notes: existing template notes, if any, are still copied into new releases as before. There is none locally. Check production before merging. If any exist, they can no longer be edited from the template, so ask the user whether to move them into instructions.

## Changed during the build (2026-12-09)

After seeing the stamp column, the user asked for two changes to the notes design above:

- **The "Add notes" / "Edit notes" row link is gone.** With the stamp moved right, it left a gap under the title. Add notes / Edit notes sits in More again, after Skip, Fail and Undo.
- **Notes are read behind an icon, not shown in full.** A note mark after the step title opens a card on hover or focus (a click keeps it open; Escape or a press elsewhere closes it) with "Notes · who · when" over the notes. Hover alone would shut out keyboard and touch users, so focus and click open it too. The card opens in the top layer because the phase panel clips its rows. Shown to everyone who can see the release.
- **Who and when.** Steps gain `notes_updated` (at, by), set whenever the notes change and cleared with them (migration 0012). It names the last editor, not the first author. Notes written before it was kept show just "Notes".
- **Two people, one step.** Notes stay one shared text. Saving over someone's newer notes is refused as a conflict (draft kept, Reload offered). A per-step log of authored entries was considered and deferred by the user.
- Mocked first as an interactive canvas, approved before the build.
