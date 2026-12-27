# Home Release Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Home shows release counts, releases in progress, a three-week release calendar and the reader's own releases; the Releases page gains a status filter for the counts to lead to.

**Architecture:** `GET /api/v1/releases` gains two fields, and everything on Home is worked out in the browser from that one list, which the Releases page already caches and refreshes. The date and grouping rules live in a pure module, `home/calendar.ts`, tested without rendering. Filter rules live in `releases/filter.ts`, used by both the counts and the Releases page, so a count always matches the list it opens.

**Tech Stack:** FastAPI, SQLAlchemy 2, React + TypeScript, TanStack Query, React Router, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-27-home-calendar-design.md`

## Global Constraints

- No migration, permission, audit event or new endpoint.
- Planned dates are plain `YYYY-MM-DD` strings, compared as strings with the reader's local today. Never `new Date("YYYY-MM-DD")`, and never step days by adding 24 hours.
- Open means planning, ready or in progress. Completed counts cover `completed_at` in the last 90 days.
- Status is always a Status Pill with its word; yellow only on In progress. One filled violet button (Create release). No Unicode glyphs as icons.
- Copy, exact: "In progress", "Next three weeks", "Your releases", "Date has passed", "Earlier dates that have passed", "No date yet", "Nothing is planned in the next three weeks.", "Completed in the last 90 days".
- Regenerate `openapi.json` and `schema.ts`. No attribution lines in commits. Placeholder people only.

## Review Focus

- **The page left open past midnight:** Today and "Date has passed" move on at the next refresh (Task 4).
- **The weeks the clocks change:** every day appears once, in order (Task 3).
- **A Sunday:** the week still starts on the Monday before it, and Sunday's column shows if something is planned (Task 3).
- **Many entries on one day, or a 32-character version:** the cell grows and the text wraps; the page never scrolls sideways (Task 4).
- **A hand-edited address, such as `?status=nonsense` or `since` without `completed`:** the full list shows, not an error or an empty page (Task 2).

---

### Task 1: The two new list fields

**Files:** Modify `backend/src/release_manager/services/releases.py`, `api/releases.py`, `api/schemas/releases.py`; regenerate `frontend/src/api/openapi.json`, `schema.ts`; update `ReleaseSummary` fixtures in frontend tests. Test: `backend/tests/test_release_list.py` (create, unless a list test file exists).

**Interfaces:** Produces `ReleaseSummaryOut.completed_at: datetime | None` and `ReleaseSummaryOut.unmerged_pr_count: int`.

- [ ] **Step 1: Failing tests:** `test_list_carries_completed_at` (set once completed, `None` before and after reopen); `test_list_counts_unmerged_prs` (statuses open, closed, merged, unknown and unchecked give 2); `test_unmerged_count_is_zero_without_a_token` (token off gives 0, stalled gives the last known count); `test_list_query_count_does_not_grow` (same number of SQL statements for 1 and 5 releases).
- [ ] **Step 2: Run:** `uv run pytest -q tests/test_release_list.py`. Expected: FAIL, missing keys.
- [ ] **Step 3: Implement** `unmerged_pr_counts(db: Session, release_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, int]` in `services/releases.py`, one grouped statement over `status in ("open", "closed")`. The route uses it unless `merge_check_state(...)` is `"off"`, in which case every count is 0.
- [ ] **Step 4: Run** the file, then the full backend suite. Regenerate the API types; `npx tsc -b` names each fixture to update.
- [ ] **Step 5: Commit** "feat: completion date and unmerged PR count on the releases list".

### Task 2: Status filter on the Releases page

**Files:** Create `frontend/src/releases/filter.ts`, `filter.test.ts`. Modify `ReleasesPage.tsx`, `ReleasesPage.test.tsx`.

**Interfaces:** Produces
- `type ReleaseFilter = "all" | "open" | "recent" | ReleaseStatus`
- `filterFrom(params: URLSearchParams): ReleaseFilter` (`status=completed&since=90d` is `"recent"`; anything unrecognised is `"all"`)
- `filterPath(filter: ReleaseFilter): string` (`/releases`, `/releases?status=open`, `/releases?status=completed&since=90d`)
- `matchesFilter(release: ReleaseSummary, filter: ReleaseFilter, now: Date): boolean`
- `CREATE_STATE = { create: true }`, a router state that opens the New release form.

- [ ] **Step 1: Failing tests** in `filter.test.ts`: each filter's matches; exactly 90 days ago is in and a moment earlier is out; `filterFrom(new URLSearchParams("status=nonsense"))` and `("since=90d")` are `"all"`; every filter survives `filterPath` then `filterFrom`.
- [ ] **Step 2: Failing tests** in `ReleasesPage.test.tsx`: a "Status" select offers All, Open, Planning, Ready, In progress, Completed, Cancelled; choosing one narrows the list and the address, replacing the history entry; it combines with search and the count line reads "Showing 1 of 4 releases"; `?status=completed&since=90d` shows the extra selected choice "Completed in the last 90 days"; an empty result says "No releases match these filters" with Clear filters, which returns focus to the search box; arriving with `CREATE_STATE` opens the form for someone who can create, and the list for anyone else.
- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement.** The select sits beside the search in the existing filter row, using `SelectField`.
- [ ] **Step 5: Run** the full frontend suite, lint and types. **Commit** "feat: filter the releases list by status".

### Task 3: Calendar rules

**Files:** Create `frontend/src/home/calendar.ts`, `calendar.test.ts`.

**Interfaces:** Produces
- `todayIso(now: Date): string`, the local calendar day
- `interface CalendarEntry { release: ReleaseSummary; destination: ReleaseSummary["destinations"][number]; overdue: boolean }`
- `interface CalendarDay { date: string; isToday: boolean; entries: CalendarEntry[] }`
- `buildCalendar(releases: ReleaseSummary[], today: string): { weeks: CalendarDay[][]; earlier: CalendarEntry[]; undated: CalendarEntry[]; empty: boolean }`
- `ownReleases(releases: ReleaseSummary[], userId: string): ReleaseSummary[]`
- `nextDate(release: ReleaseSummary): string | null`, the soonest planned date of a destination that isn't completed

- [ ] **Step 1: Failing tests:**
  - today `2027-01-05` gives weeks starting `2027-01-04`, `-11`, `-18`, five days each
  - today Sunday `2027-01-10` still starts at `2027-01-04`
  - one Saturday entry gives every week six days; one Sunday entry gives seven, Saturday included
  - today `2026-03-26` and `2026-10-22` (clock changes) give consecutive, unique dates; run under `TZ=Europe/London` and `TZ=Australia/Sydney`
  - `todayIso` gives the local day at 23:30 and 00:30 in both zones
  - completed and cancelled releases are left out
  - overdue: before today and not completed. Today isn't overdue, and a completed destination never is
  - a completed destination before this week isn't in `earlier`
  - entries on a day are ordered by version (numeric-aware), then destination code; `earlier` is oldest first
  - `empty` is true when no day has an entry, even with undated ones
  - `ownReleases` is open releases by `nextDate`, undated last
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement**, building days with `new Date(year, month, day + n)`. **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "feat: work out the release calendar".

### Task 4: The Home page

**Files:** Create `frontend/src/home/HomePage.tsx`, `ReleaseCounts.tsx`, `InProgressReleases.tsx`, `ReleaseCalendar.tsx`, `OwnReleases.tsx`, `HomePage.test.tsx`. Delete `frontend/src/app/HomePage.tsx`. Modify `app/App.tsx`, `app/App.test.tsx`, `app/nav.ts` (drop `description`, now unused), `app/base.css`, `releases/ReleaseReadiness.tsx`.

**Interfaces:**
- Consumes Tasks 1 to 3, `useReleases`, `StatusPill`, and the destination labels and tones in `DestinationProgress.tsx`.
- Changes `readinessFlags(release)` to call a new `missingItems({ components, destinations, unmerged }: { components: number; destinations: number; unmerged: number }): string[]`, which Your releases also uses, so both say the same words.

- [ ] **Step 1: Failing tests** (fixed clock, 5 January 2027):
  - counts: each number, its accessible name ("5 open") and its address; zeros shown
  - In progress: absent when nothing runs; a failed destination reads "A step failed" with 4/12; the release links to its runbook tab
  - calendar: a table with weekday headings; today's cell reads "Today"; a planning or ready release shows its own status and an in progress one shows the destination's; "Date has passed", the earlier and undated lines, and the empty sentence
  - no grid and list exposed together: the table at desktop width, the list at 40rem and below, through a mocked `matchMedia`
  - Your releases: absent for someone who owns none; "No components have been added." in Planning; the next date otherwise
  - Create release shown only with `manage_releases`, and it opens the form
  - no releases: the Releases page's empty message, and no counts or calendar
  - loading, failed first load with Retry, and a failed refresh that keeps the page
  - the clock passing midnight, then a refresh, moves Today
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** to the approved mockup. Replace `App.test.tsx`'s "Home still lists every page the user can open" with a check that Home no longer repeats the navigation.
- [ ] **Step 4: Run** the full frontend suite, lint, types and build.
- [ ] **Step 5: View** at 1280, 768 and 375 with ordinary data, an empty calendar, five entries on one day and a 32-character version. Home itself adds no sideways scroll.
- [ ] **Step 6: Commit** "feat: a release calendar on Home".

### Task 5: End to end and documents

**Files:** Create `e2e/tests/home.spec.ts`. Modify `DESIGN.md` (Home, and the Releases List filter), `PRODUCT.md`.

- [ ] **Step 1: Write the spec:** create a release with a destination planned for today and one without a date; Home shows the first under Today and the second under No date yet; mark it ready and its pill reads Ready; the ready count opens the Releases page with that filter and the release listed; Create release on Home opens the form.
- [ ] **Step 2: Update the documents.**
- [ ] **Step 3: Run everything:** backend, frontend, API types with no diff, all E2E specs with `--trace off`.
- [ ] **Step 4: Commit** "test: Home's calendar end to end" and "docs: Home is a release calendar".
