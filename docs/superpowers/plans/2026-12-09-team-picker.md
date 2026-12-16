# Team Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the component form's free-text Team box with a dropdown of existing teams plus an explicit "New team…" path.

**Architecture:** Frontend only. `ComponentForm` keeps one effective team string; the select chooses between "" (No team), an existing name, or a new-team mode that reveals a text field. The API and server-side spelling rules are unchanged.

**Tech Stack:** React 19, Vitest + Testing Library + MSW, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-component-team-design.md` (UI → Component form, revised 2026-12-09)

## Global Constraints

- Option order: `No team`, existing teams A–Z (from `teamNames`), `New team…`.
- Copy: select label `Team`; text field label `New team name`; hint `Creates a team other components can use.`; empty-name error `Enter a team name.`
- Use the existing `SelectField` and `Field`; no new styles. Visual check through impeccable.
- Edit sends `team` only when the effective team differs from the stored one; "No team" on a component with a team sends `""`.

## Review Focus

1. A component whose stored team is not in `teams` (should not happen, but a stale list after another admin's edit could cause it): the select must still show it as selected, not fall back to "No team" and silently clear it on save. Test in Task 1.
2. Switching from "New team…" back to an existing team discards the typed name. Covered by the effective-team rule; test in Task 1.

---

### Task 1: Team dropdown in ComponentForm

**Files:**
- Modify: `frontend/src/admin/components/ComponentForm.tsx`
- Test: `frontend/src/admin/components/ComponentsPage.test.tsx` (`describe("team")`)
- Modify: `e2e/tests/catalogues.spec.ts`, `e2e/tests/releases.spec.ts` (choose "New team…" then fill "New team name")

**Interfaces:** `ComponentForm` props unchanged (`teams: string[]`).

- [ ] **Step 1: Rewrite the team tests (failing)**
  - `"lists No team, every team, then New team…"`: options of the Team select are exactly `["No team", "Billing", "Payments", "New team…"]` given teams `Payments`, `payments`, `Billing`, `""`; no "New team name" field until "New team…" is chosen.
  - `"sends an existing team chosen from the list"`: add form, choose `Payments` → POST body `team: "Payments"`.
  - `"creates a new team from New team…"`: choose `New team…` → `New team name` is focused and shows the hint; type ` Messaging ` → POST `team: "Messaging"`.
  - `"asks for a name when New team… is left empty"`: choose `New team…`, Save → `Enter a team name.` shown, field `aria-invalid`, no POST.
  - `"switching back from New team… drops the typed name"`: choose New team…, type `X`, choose `Billing` → POST `team: "Billing"`.
  - `"keeps a stored team missing from the list selected"`: edit a component with team `Ops` while `teams` lacks it (listing where only that component has it is enough since teams come from the list; use a second fetch returning a list without it is unnecessary — assert the select shows `Ops` selected) and save a description change → PATCH has no `team`.
  - Update `"edit leaves an untouched team out and sends a cleared one"` to clear by choosing `No team`.
  - Update `"says when … another spelling"` tests to use New team… with the differently cased name.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/admin/components` — new tests FAIL.
- [ ] **Step 3: Implement** in `ComponentForm.tsx`: state `teamChoice: string` (`""`, a team name, or the sentinel `NEW_TEAM`), `newTeam: string`; effective team = `teamChoice === NEW_TEAM ? newTeam.trim() : teamChoice`. Options include the component's stored team if `teams` lacks it. Choosing New team… focuses the name field (ref + effect/microtask). Validate empty new name client-side like the method error. Remove the datalist.
- [ ] **Step 4: Run** `npx vitest run && npm run -s typecheck && npm run -s lint && npx prettier --check src` — all pass.
- [ ] **Step 5: Update e2e helpers and run** `bash scripts/e2e.sh` — all pass; dev backend `/readyz` still ready.
- [ ] **Step 6: Commit** `fix(web): pick a component's team from a list, with an explicit New team…`
