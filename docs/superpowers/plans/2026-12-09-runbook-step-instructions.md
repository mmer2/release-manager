# Runbook Step Instructions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Label step instructions with an "Instructions" caption in a stone block, and fold them behind "Show instructions" on Done and Skipped release steps.

**Architecture:** Frontend only. `SortableStep` renders instructions inside a new `StepInstructions` group (caption + stone block wrapping the existing `FoldedMarkdown`). A new optional prop `foldInstructions` replaces the group with a text button until pressed. `RunbookTab` passes `foldInstructions` for Done/Skipped steps; the template page leaves it off.

**Tech Stack:** React 19, Vitest + Testing Library, CSS in `frontend/src/app/base.css`.

**Spec:** `docs/superpowers/specs/2026-12-09-runbook-step-instructions-design.md`

## Global Constraints

- Caption text `Instructions`; button text `Show instructions` / `Hide instructions`.
- Group: `role="group"`, `aria-labelledby` its caption (same pattern as `StepNotes`).
- Block: background `var(--stone)`, radius 6px (`--radius-sm`), padding 12px 16px, 8px above the group.
- Fold only Done and Skipped; In progress, Failed, Not started stay open.
- Follow DESIGN.md; visual check through impeccable at 1280px and 1024px.

## Review Focus

1. A step that becomes Done while its instructions were opened by hand: they fold again (state resets when `foldInstructions` turns on). Test in Task 1.
2. The existing six-line fade fold still works inside the block (its "Show instructions" button must not collide with the finished-step button's name). The long-text fold keeps its own button inside the group; the finished-step button sits outside it. Asserted by role queries scoped to the group in Task 1.

---

### Task 1: Instructions group and finished-step fold

**Files:**
- Modify: `frontend/src/app/SortableStep.tsx` (new `StepInstructions`, new prop `foldInstructions?: boolean`)
- Modify: `frontend/src/releases/RunbookTab.tsx` (`RunbookStepRow` passes `foldInstructions={step.status === "done" || step.status === "skipped"}`)
- Modify: `frontend/src/app/base.css` (`.step-instructions-group`, `.step-instructions-caption`, `.step-instructions-block`)
- Modify: `DESIGN.md` (step-row paragraph)
- Test: `frontend/src/releases/RunbookTab.test.tsx`, `frontend/src/admin/template/TemplatePage.test.tsx`

- [ ] **Step 1: Failing tests** (in `RunbookTab.test.tsx`, using the file's existing release/step fixtures)
  - `"labels a step's instructions"`: a not-started step with instructions `Check **logs**` → `getByRole("group", { name: "Instructions" })` contains `logs` in a `strong`.
  - `"shows no instructions group for a step without instructions"`.
  - `"folds a done step's instructions behind Show instructions"`: done step → no Instructions group; button `Show instructions` has `aria-expanded="false"`; click → group visible, button reads `Hide instructions` with `aria-expanded="true"`.
  - `"folds a skipped step's instructions"`: same for skipped (group absent, button present).
  - `"keeps instructions open on failed and in-progress steps"`: group present, no `Show instructions` button.
  - `"folds again when a step becomes done"`: render done step, open it, rerender/refetch with it done after a status change from in-progress → done: for simplicity, start in progress (open), then the server returns it done after pressing Done → group gone.
  - In `TemplatePage.test.tsx`: `"labels template step instructions"` → group named Instructions present.
- [ ] **Step 2: Run** `npx vitest run src/releases/RunbookTab.test.tsx src/admin/template` — new tests FAIL.
- [ ] **Step 3: Implement** `StepInstructions({ source, fold })` in `SortableStep.tsx`: `shown` state; `useEffect` resets `shown` to false when `fold` becomes true; when `fold && !shown` render only the `btn-text` button; otherwise render the group (caption + `.step-instructions-block` wrapping `FoldedMarkdown`) and, when `fold`, the `Hide instructions` button after it. Add the CSS; update DESIGN.md.
- [ ] **Step 4: Run** `npx vitest run && npm run -s typecheck && npm run -s lint && npx prettier --check src` — all pass.
- [ ] **Step 5: Visual check** via a temporary e2e screenshot (not committed) at 1280 and 1024; run `bash scripts/e2e.sh` with the temporary lines removed — all pass.
- [ ] **Step 6: Commit** `feat(web): label runbook step instructions and fold them once finished`
