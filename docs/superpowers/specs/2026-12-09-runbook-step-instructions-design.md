# Runbook step instructions: design

## Intent

On a runbook step row, the record of what happened (time · person, a skip or fail reason), the source line ("Added by …") and the instructions are all small lines of similar weight and colour, with nothing saying which is which. People can't tell at a glance that the instructions are instructions, and on a finished step the instructions blur into the record. The row should make the two kinds of text obviously different, and let a finished step read as its record.

## Goals

- Instructions are labelled and visibly set apart from the record and source lines.
- A finished step (Done or Skipped) reads as its record; its instructions are one click away.

## Non-goals

- No change to the status pill, the status line's content, notes, or step actions.
- No change to placeholders or how instructions are written.

## Added during the build (2026-12-09)

- **Ad hoc steps drop "Added by …".** The user asked for it mid-build: the line is not needed on the runbook. A step's source line now appears only for a renamed Deploy step ("Deploys Email Service"). Who added an ad hoc step is still in the release History.
- **Keyboard reorder past a much taller step.** The taller instruction blocks exposed a dnd-kit behaviour: one arrow press carrying a short step past a much taller one skipped it. The keyboard coordinate getter now centres the carried step on the step it moves to, so each press moves exactly one place, up or down, within a phase.

## Approaches

- **A. Caption + tinted block, folded on finished steps (chosen).** An "Instructions" caption, matching the existing Notes caption, over the instructions in a stone block. Done and Skipped steps show a "Show instructions" text button instead. Clear labelling and shorter finished rows; seeing a finished step's instructions takes a click.
- **B. Record moved to the right under the pill.** Very clear separation, but long skip/fail reasons would be squeezed into a narrow column and the row's right side gets busy beside the actions.
- **C. Caption only.** Smallest change, but finished steps stay long and the two kinds of text are still alike.

## Design

**Order in the row body (unchanged except the instructions):** title; status line and reason; source line; instructions; notes.

**Instructions block** (every row that has instructions, release runbook and global template alike, since both use `SortableStep`):
- A named group (`role="group"`, labelled by its caption), like Notes.
- Caption "Instructions": the Notes caption style (caption size, 500, muted).
- Body: the existing Markdown at its existing size, on Warm Stone (`stone`), 6px radius, 12px by 16px padding, 8px above the block. Long instructions still fold to about six lines behind the fade and "Show instructions" / "Hide instructions", inside the block.
- Inline code and code blocks inside it keep their deep-stone fill, which still reads against stone.

**Finished steps (release runbook only):**
- When the step's status is Done or Skipped, the block is replaced by a "Show instructions" text button (the existing `btn-text`), `aria-expanded="false"`. Pressing it shows the block and the button becomes "Hide instructions".
- In progress, Failed and Not started show the block open. Failed stays open because the step is about to be retried.
- The choice is per row and local; it resets on reload. Marking a step Done while its instructions are open folds them.

**DESIGN.md:** update the step-row paragraph to describe the caption, the stone block and the fold for finished steps.

## Tests

- A step with instructions renders an "Instructions" group whose caption is "Instructions" and which contains the rendered Markdown.
- A step without instructions renders no group and no button.
- Done and Skipped steps show "Show instructions" (collapsed) and no group; pressing it reveals the group and the button reads "Hide instructions".
- Failed, In progress and Not started steps show the group open with no fold button.
- The template page shows the group with no finished-step fold.

## Left to the builder (my calls)

- Applying the caption and block to the template page too, for consistency.
- Using stone rather than deep stone for the block, so inline code (deep stone) stays distinguishable.
