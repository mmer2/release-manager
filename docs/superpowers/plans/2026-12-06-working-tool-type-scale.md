# Release Manager — Working-Tool Type Scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tighten the app's type and control sizes from the marketing-site scale to a working-tool scale, keeping the same fonts, colours and layout.

**Architecture:**
- Change the shared tokens in `frontend/src/app/base.css` (`--text-*`, `--control-height`, `--bar-height`) and the few hard-coded sizes.
- Tighten row and cell padding where the mock showed it.
- Update DESIGN.md.
- Visual verification by screenshots of every screen.

There is no backend change.

**Tech Stack:** React 19 + TS + Vite; plain CSS custom properties; Playwright for screenshots.

**Spec:** `docs/superpowers/specs/2026-12-06-working-tool-type-scale-design.md` (approved by the user from a side-by-side mock, 2026-12-06).

## Global Constraints

- **Branch:** `feature/type-scale` off `main`, in place. PR to `main`; checks `backend`, `frontend`, `api-types`, `e2e`. Commits `type(scope): summary`, no trailers.
- **Target sizes, from the spec table:**

  | Token / element | New value |
  |---|---|
  | `--text-base` (body, table cells, inputs, row text) | 14px (0.875rem) |
  | Labels and buttons | 13px (0.8125rem) |
  | Hints, meta lines, table headers | 12–12.5px; **never below 12px** |
  | `--text-md` (section headings) | 16px (1rem) |
  | `--text-2xl` (serif page title) | 25px (~1.5625rem) |
  | `--control-height` (primary/quiet buttons, inputs) | 38px (2.375rem) |
  | Small buttons and step Done (currently `2.25rem`) | 32px (2rem) |
  | `--bar-height` | 52px (3.25rem) |
  | Intermediate steps (`--text-lg`, `--text-xl`) | about 1.125× apart |

- **Padding:** row and cell padding tightens proportionally, as in the mock: table cells about 9px vertical, runbook rows about 10px.
- **Keep:** fonts (Poppins, Noto Serif titles), colours, radii, layout and copy.
- **Hard-coded sizes:** replace with tokens. Known ones: `font-size: 0.9375rem`, `font-size: 0.9em`, `font-size: 1.125rem` (panel titles → `--text-md`), and the repeated `height`/`min-height: 2.25rem`. A `min-height: 4rem` row becomes proportionally smaller.
- **Hit targets:** interactive elements stay at least 32px tall. Checkbox and radio hit areas stay at least 24px.
- **UI work goes through Impeccable:** `context --target`, `craft-floor.md`, DESIGN.md.
- **Screenshots:** use route interception and never write to the dev DB. Put them in `.impeccable/review/type-scale/`.

## Review Focus

1. **No text below 12px anywhere** (hints, table headers, meta lines). Test: Task 1 step 4 screenshot audit, plus a grep showing no `font-size` below `0.75rem` remains.
2. **Nothing wraps, clips or misaligns at 1024px:**
   - the releases list's five columns;
   - the create form's destination date column;
   - runbook rows with Done/Start/More;
   - admin tables.
   Test: Task 1 step 4, the 1024 captures.
3. **Controls stay usable:** inputs at 38px still show their focus ring and values without clipping; step Done at 32px stays a comfortable target. Test: Task 1 step 4 captures of focused inputs and the runbook.
4. **Tests that pin sizes or heights** are updated, not deleted. Test: the full vitest run.
5. **E2E selectors are unaffected** (no copy or role changes). Test: the e2e run.

---

### Task 1: Apply the working-tool scale

**Files:**
- Modify: `frontend/src/app/base.css` (tokens at the top plus the hard-coded sizes), `DESIGN.md` (typography and component tokens), any frontend tests that assert sizes

- [ ] **Step 1: Capture "before" screenshots.** Take every screen at 1024 and 1440 with route interception, into `.impeccable/review/type-scale/before/`:
  - sign-in
  - home
  - releases list
  - create form
  - release page: Overview, Runbook and History tabs
  - Edit release
  - admin: users, components, destinations, template, audit log
- [ ] **Step 2: Change the tokens and replace the hard-coded sizes** per Global Constraints; tighten row and cell padding.
- [ ] **Step 3: Run** `npx vitest run`, `npm run typecheck`, `npm run lint`, prettier. Fix any size-pinned tests.
- [ ] **Step 4: Capture "after" screenshots** of the same set into `.impeccable/review/type-scale/after/`.
  - Audit them against the Review Focus items: nothing below 12px, no wrapping, clipping or misalignment at 1024, focus rings intact.
  - Fix what's found.
  - `grep -nE "font-size: *0\.[0-6][0-9]*rem" frontend/src/app/base.css` returns nothing below 0.75rem.
- [ ] **Step 5: Update DESIGN.md** typography and component tokens to the new values. Run the Impeccable sidecar refresh if the skill asks for it.
- [ ] **Step 6: Run** `./scripts/e2e.sh` once, then `curl -s localhost:8000/readyz`.
- [ ] **Step 7: Commit** `feat(web): a working-tool type scale`. The DESIGN.md change can go in a separate `docs(design): …` commit.
