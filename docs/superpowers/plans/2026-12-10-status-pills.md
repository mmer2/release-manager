# Status Pills and Lighter Table Type Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every status in the app reads as a pill from one family, and the four data tables share a lighter type treatment.

**Architecture:** A shared `StatusPill` component with six tones (CSS by `[data-tone]`); each status owner maps its value to a tone beside its existing label map. Table weights change in `base.css` only.

**Tech Stack:** React + TypeScript, Vitest + Testing Library, plain CSS (`base.css`).

**Spec:** `docs/superpowers/specs/2026-12-10-release-status-pills-design.md`

## Global Constraints

- Tones and colours exactly: current = ink on `--yellow`; success = `--success` on `--success-tint`; danger = `--danger` on `--danger-tint`; warning = `--warning` on `--warning-tint`; neutral = `--muted` on `--panel` with a `--hairline` border; quiet = `--muted` on `--stone-deep`.
- Pill: `min-width: var(--pill-width)`, `height: var(--pill-height)`, padding `0 var(--space-3)`, `font-size: var(--text-sm)`, `font-weight: 500`, `line-height: 1`, `white-space: nowrap`, 1px border (transparent unless neutral), `border-radius: var(--radius-pill)`.
- The pill's text is the status word; no `aria-hidden`, no extra sr-only text.
- Yellow (current) only for In progress.
- `.release-status` class stays on the release page head's pill (e2e locates it).
- Runbook step pills (`.step-pill`) are untouched.

## Review Focus

- "Locked until 18:30" and "A step failed" are longer than `--pill-width`: the pill grows, the word never truncates or wraps. Checked by eye in Task 3 Step 6.
- Cancelled release / deactivated user rows: the row's faint greyscale treatment still applies over the pill (`.row-inactive` filter); the word stays readable. Checked by eye.
- The release page head pill sits on the meta line with the branch and owner: it must not push the line out of vertical alignment. Checked by eye.
- A user who is both locked and has a temporary password: the Locked pill wins (current behaviour returns early); unchanged.
- Destination overview meta line wraps on narrow screens with the pill as one unit (no split inside the pill): `white-space: nowrap` covers it.

---

### Task 1: StatusPill and table type

**Files:**
- Create: `frontend/src/app/StatusPill.tsx`
- Create: `frontend/src/app/StatusPill.test.tsx`
- Modify: `frontend/src/app/base.css` (`.data-table thead th`, `.releases-table .cell-version`, `.progress-list .progress-code`; new `.status-pill` block beside `.step-pill`)

**Interfaces:**
- Produces: `export type PillTone = "current" | "success" | "danger" | "warning" | "neutral" | "quiet";` and `export function StatusPill({ tone, children, className }: { tone: PillTone; children: ReactNode; className?: string }): JSX.Element` rendering `<span className={"status-pill" + (className ? " " + className : "")} data-tone={tone}>{children}</span>`.

- [ ] **Step 1: Write the failing test** `StatusPill.test.tsx`, `"shows the word in a pill carrying its tone"`: render `<StatusPill tone="success">Completed</StatusPill>`; `screen.getByText("Completed")` has class `status-pill` and attribute `data-tone="success"`; render with `className="release-status"` and assert both classes are present.
- [ ] **Step 2: Run** `npx vitest run src/app/StatusPill.test.tsx` from `frontend/`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `StatusPill.tsx` per Interfaces, and the `.status-pill` CSS per Global Constraints with one rule per `[data-tone]`. In the same edit: `.data-table thead th` weight 600 → 500; `.releases-table .cell-version` 600 → 500; `.progress-list .progress-code` 600 → 500.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): a shared status pill and lighter table type`

### Task 2: Release and destination statuses as pills

**Files:**
- Modify: `frontend/src/releases/api.ts` (beside `STATUS_LABEL`)
- Modify: `frontend/src/releases/DestinationProgress.tsx` (beside `DESTINATION_STATUS_LABEL`)
- Modify: `frontend/src/releases/ReleasesPage.tsx:36-45`, `frontend/src/releases/ReleasePage.tsx:176-178`, `frontend/src/releases/ReleaseDestinations.tsx:153-155`
- Modify: `frontend/src/app/base.css` (remove `.release-status` and `.release-status.status-off` colour/weight rules, `.destination-status` rules)
- Test: `frontend/src/releases/ReleasesPage.test.tsx`, `frontend/src/releases/ReleasePage.test.tsx`

**Interfaces:**
- Consumes: `StatusPill`, `PillTone` from Task 1.
- Produces: `export const RELEASE_STATUS_TONE: Record<ReleaseStatus, PillTone> = { planning: "neutral", in_progress: "current", completed: "success", cancelled: "quiet" }` and `export const DESTINATION_STATUS_TONE: Record<Progress["status"], PillTone> = { not_started: "neutral", in_progress: "current", failed_attention: "danger", completed: "success" }`.

- [ ] **Step 1: Write the failing tests.**
  - `ReleasesPage.test.tsx`, in `"lists releases newest first with status as words"`: for each fixture row, `within(rowOf(v)).getByText(<label>)` has class `status-pill` and `data-tone` per `RELEASE_STATUS_TONE` (cover planning → neutral, in_progress → current, cancelled → quiet).
  - `ReleasePage.test.tsx`: new test `"the release head shows its status as a pill"`: render a completed release; `getByText("Completed", { selector: ".release-status" })` has class `status-pill` and `data-tone="success"`.
  - `ReleasePage.test.tsx`, beside the existing `"A step failed"` assertion (~line 2194): the "A step failed" element has class `status-pill` and `data-tone="danger"`.
- [ ] **Step 2: Run** `npx vitest run src/releases/ReleasesPage.test.tsx src/releases/ReleasePage.test.tsx`. Expected: the new assertions FAIL (no `status-pill` class).
- [ ] **Step 3: Implement.** Add the two tone maps. Releases list: `<StatusPill tone={RELEASE_STATUS_TONE[release.status]}>{STATUS_LABEL[release.status]}</StatusPill>` in place of the `.status` span. Release head: `<StatusPill tone={RELEASE_STATUS_TONE[release.status]} className="release-status">`, dropping the `writable`-based `status-off`. Destination meta: `<StatusPill tone={DESTINATION_STATUS_TONE[rd.status]}>` in place of the `.destination-status` span. Remove the now-unused CSS listed in Files.
- [ ] **Step 4: Run** the two test files, then `npx vitest run src/releases`. Expected: PASS (RunbookTab's `.release-status` selector test included).
- [ ] **Step 5: Commit** `feat(web): release and destination statuses as pills`

### Task 3: Admin statuses as pills, DESIGN.md

**Files:**
- Modify: `frontend/src/admin/users/UsersPage.tsx:28-40`, `frontend/src/admin/components/ComponentsPage.tsx:56`, `frontend/src/admin/destinations/DestinationsPage.tsx:25`
- Modify: `frontend/src/app/base.css` (remove `.status`, `.status-off`, `.status-locked` once no `.tsx` uses them; keep `.status-note-inline`)
- Modify: `DESIGN.md`
- Test: `frontend/src/admin/users/UsersPage.test.tsx`, `frontend/src/admin/components/ComponentsPage.test.tsx`, `frontend/src/admin/destinations/DestinationsPage.test.tsx`

**Interfaces:**
- Consumes: `StatusPill` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - `UsersPage.test.tsx`, beside lines 189-197: "Deactivated" → `status-pill`, `data-tone="quiet"`; the `/^Locked until /` element → `data-tone="warning"`; "Active" → `data-tone="neutral"`; the "Temporary password" note (where a fixture has one) is not inside the pill.
  - `ComponentsPage.test.tsx` (~line 135/144) and `DestinationsPage.test.tsx` (~line 131): "Archived" → `data-tone="quiet"`, "Active" → `data-tone="neutral"`, both with class `status-pill`.
- [ ] **Step 2: Run** the three admin test files. Expected: new assertions FAIL.
- [ ] **Step 3: Implement.** Users: Deactivated → quiet, Locked until … → warning, Active → neutral, with `status-note-inline` "Temporary password" kept as a sibling after the pill. Components and Destinations: Active → neutral, Archived → quiet. Then confirm `grep -rn '"status\b\|status-off\|status-locked' frontend/src --include=*.tsx` finds no class uses (role="status" and `status-note*` are fine) and delete `.status`, `.status-off`, `.status-locked` from `base.css`.
- [ ] **Step 4: DESIGN.md.** Add a "Status Pill" component entry (tones, sizes and uses from the spec's table); reword the Don't rule "Don't use coloured status pills or dots per row; status is words." to "Don't use dots, icons or row tints for status; status is a pill from the one family, the word always inside it."; set table header and name weights to 500 wherever DESIGN.md states them (`grep -n "600" DESIGN.md` near table/header/version text); update the releases list paragraph ("Status is words" → the pill) and the admin tables' status wording.
- [ ] **Step 5: Run** from `frontend/`: `npx vitest run`, `npm run -s typecheck`, `npm run -s lint`, `npx prettier --check src`. All PASS. Then `bash scripts/e2e.sh` from the repo root: all pass. Then `curl -s -o /dev/null -w "%{http_code}" http://localhost:8000/readyz` prints `200`.
- [ ] **Step 6: Look.** On the dev app, check `/releases`, a release page (head pill, Overview destination pills), and the three admin pages: long pills ("Locked until …", "A step failed") grow, faint rows stay readable, the release head meta line stays aligned. (The user does this if no browser session is available.)
- [ ] **Step 7: Commit** `feat(web): admin statuses as pills; one status pill family in DESIGN.md`
