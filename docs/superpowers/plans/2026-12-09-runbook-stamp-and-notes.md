# Runbook Stamp Column and Night-only Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move a step's stamp into its own column left of the pill, drop Notes from the step forms, and give tickers an "Add notes" / "Edit notes" link on the row.

**Architecture:** Frontend only; the API already defaults `notes_md`. `StepFields`/`useStepDraft` lose notes. `SortableStep` gains a `stamp` slot in `.step-end` and a `links` line at the end of the body that holds the instructions toggle and an optional `notesAction`. `useStepStatusControl` returns `stamp` and `notesAction`; ⋯ loses "Edit notes".

**Tech Stack:** React 19, Vitest + Testing Library, CSS in `frontend/src/app/base.css`.

**Spec:** `docs/superpowers/specs/2026-12-09-runbook-stamp-and-notes-design.md`

## Global Constraints

- Stamp column 12rem (`--stamp-width`), caption-size muted, one line, ellipsis, `title` holds the full stamp; collapses below 48rem, where the under-title line shows instead.
- Screen readers keep reading the status and stamp right after the title: the under-title line stays in the DOM (visually hidden at 48rem and up); the column is `aria-hidden`.
- Link copy: `Add notes` (no notes) / `Edit notes` (has notes); `btn-text`; only when the viewer can tick, the release is writable, and the runbook is not in edit mode.
- Template page: no stamp column, no "Has notes".

## Review Focus

1. A not-started step: the column shows "—", the under-title line shows no visible "—" at 48rem and up. Test in Task 2.
2. "failed earlier, resolved" and reasons stay under the title, not in the column. Test in Task 2.
3. Edit-mode rows show no notes link (the row's tools are for structure there). Test in Task 1.

---

### Task 1: Night-only notes

**Files:** `frontend/src/app/StepFields.tsx`, `frontend/src/app/SortableStep.tsx`, `frontend/src/releases/StepStatusControl.tsx`, `frontend/src/releases/RunbookTab.tsx`, `frontend/src/app/base.css`; tests `RunbookTab.test.tsx`, `RunbookStepForm.test.tsx`, `TemplatePage.test.tsx`.

- [ ] **Step 1: Failing tests**
  - Template add and edit forms have no `Notes` textbox; the POST/PATCH body has no `notes_md`. The template row shows no "Has notes".
  - Release add/edit step form has no `Notes` textbox; bodies carry no `notes_md`.
  - A ticker sees `Add notes` on a step without notes; clicking it opens the form named for the notes (existing `StepNotesForm`); a step with notes shows `Edit notes`.
  - Readers and read-only releases: no notes link. Edit mode: no notes link.
  - ⋯ no longer has `Edit notes`.
  - Existing "contributor edits notes on a template step" test now goes through the row link.
- [ ] **Step 2: Run** — new tests FAIL.
- [ ] **Step 3: Implement.** Remove notes from `StepText`, `useStepDraft` and `StepFields`. `SortableStep`: `notes` prop becomes `"none" | "full"` (default `"none"`), and there's a new `notesAction?: ReactNode`. Lift the finished-step toggle out of `StepInstructions` so the body ends with a `.step-links` line (toggle, then `notesAction`; flex, gap 16px; rendered only when non-empty). Control: `notesAction` = `canTick && !editing ? <button className="btn-text">Add notes|Edit notes</button> : null`, opening `{ kind: "notes" }`; drop the ⋯ "Edit notes" button.
- [ ] **Step 4: Run** full `npx vitest run`, typecheck, lint, prettier — pass.
- [ ] **Step 5: Commit** `feat(web): notes are written on the night, from the step row`

### Task 2: Stamp column

**Files:** `frontend/src/releases/StepStatusControl.tsx`, `frontend/src/app/SortableStep.tsx`, `frontend/src/app/base.css`, `DESIGN.md`; tests `RunbookTab.test.tsx`.

- [ ] **Step 1: Failing tests**
  - A done step's row has a `.step-stamp` (in `.step-end`, before the pill) whose text is `${clock} · Sam Ops` and whose `title` matches; it is `aria-hidden`.
  - A not-started step's `.step-stamp` reads `—`.
  - The skip reason and "failed earlier, resolved" are inside `.step-body`, not `.step-stamp`.
  - The template page renders no `.step-stamp`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `StepStamp({ step })` (aria-hidden column) and keep `StepStatusLine`, with its stamp part wrapped in `.step-status-line-stamp` (visually hidden at ≥48rem). `SortableStep` gets `stamp?: ReactNode` rendered first in `.step-end`. CSS: `.step-stamp { width: var(--stamp-width); … }`, plus a 48rem media query that swaps them. Update DESIGN.md.
- [ ] **Step 4: Run** the full checks; then a visual check through a temporary e2e screenshot at 1280 and 1024 (not committed); then `bash scripts/e2e.sh` clean.
- [ ] **Step 5: Commit** `feat(web): show a runbook step's stamp in its own column`
