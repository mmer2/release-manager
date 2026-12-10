# Releases List: Destination Codes Only Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Destinations column on `/releases` lists each release's destination codes and nothing else.

**Architecture:** One component (`DestinationsCell` in `ReleasesPage.tsx`) stops rendering `DestinationProgress` and planned dates; its CSS loses the rules only that cell used. No API, schema or release-page change.

**Tech Stack:** React + TypeScript, Vitest + Testing Library, plain CSS (`base.css`).

**Spec:** `docs/superpowers/specs/2026-12-10-releases-destinations-codes-design.md`

## Global Constraints

- Codes only, in the release's destination order: "EU  US  AU". No marks, colour or tints per region.
- Screen readers hear the list of codes, the same as shown; no hidden progress words.
- "No destinations" stays as it is (`cell-unset`, faint).
- `DestinationProgress` and `.progress-code` stay: the release page and runbook tabs still use them.
- No API change.

## Review Focus

- A release with one destination: the list still has its accessible name "Destinations" and one item. Covered by the cancelled/single rows already in the fixtures; no new test.
- A destination with a planned date or a failed step: neither its date nor any mark or progress word appears in the row. Pinned in Task 1's test.
- Many destinations (5+): codes wrap inside the cell with the existing `.progress-list` gaps rather than overflowing. Checked by eye in Step 6.
- Cancelled rows: codes inherit the row's faint `row-inactive` styling. Checked by eye in Step 6.

---

### Task 1: Codes-only Destinations cell

**Files:**
- Modify: `frontend/src/releases/ReleasesPage.tsx:4-40` (imports and `DestinationsCell`)
- Modify: `frontend/src/app/base.css:2608-2637` (`.progress-list` block)
- Modify: `DESIGN.md:447` (releases list paragraph)
- Test: `frontend/src/releases/ReleasesPage.test.tsx:254-301`

**Interfaces:**
- Consumes: `ReleaseSummary["destinations"]` (fields used: `code` only).
- Produces: nothing other tasks use.

- [ ] **Step 1: Rewrite the failing test.** Replace `'releases list shows per-destination progress and planned dates, "—" when not started'` with `"releases list shows each destination's code and nothing else"`, keeping the same `2524` fixture (AU completed 18/18 planned 2026-12-04, EU failed_attention 9/20 no date, US not_started planned 2026-12-05) and the empty `2525` row. Assertions:

```ts
const cell = within(rowOf("2524")).getByRole("list", { name: "Destinations" });
expect(within(cell).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
  "AU",
  "EU",
  "US",
]);
const row = rowOf("2524");
for (const gone of ["18/18", "9/20", "—", "done", formatPlannedDate("2026-12-04"), formatPlannedDate("2026-12-05")]) {
  expect(row).not.toHaveTextContent(gone);
}
expect(row.querySelector("[data-mark]")).toBeNull();
expect(rowOf("2525")).toHaveTextContent("No destinations");
```

  Keep the `columnheader` "Destinations" assertion.

- [ ] **Step 2: Run** `npx vitest run src/releases/ReleasesPage.test.tsx` from `frontend/`. The new test FAILS (items read "AU18/18…").

- [ ] **Step 3: Implement.** `DestinationsCell` renders `<ul className="progress-list" aria-label="Destinations">` with `<li key={d.code}><span className="progress-code">{d.code}</span></li>` per destination. Update its doc comment to `"EU  US  AU"`. Drop the `DestinationProgress` and `formatPlannedDate` imports from `ReleasesPage.tsx`. In `base.css`, delete `.progress-list .progress-count` and `.progress-date`, and change the `.progress-list` comment to describe codes ("Each destination's code, on one line where they fit"). Leave `.progress-list li` and `.progress-list .progress-code` as they are.

- [ ] **Step 4: DESIGN.md.** In the releases list paragraph (line 447), replace the sentence starting "A Destinations column follows Owner and lists each destination as a progress token…" with: "A Destinations column follows Owner and lists the release's destination codes in its destination order (\"EU  US  AU\"), 600 with 0.04em tracking, wrapping 4px by 16px; progress and planned dates belong to the release page." Leave the rest of the paragraph.

- [ ] **Step 5: Run** from `frontend/`: `npx vitest run`, `npm run -s typecheck`, `npm run -s lint`, `npx prettier --check src`. All PASS. Then `bash scripts/e2e.sh` from the repo root: all pass. Then confirm the dev backend: `curl -s -o /dev/null -w "%{http_code}" http://localhost:8000/readyz` prints `200` (restart with `docker compose restart backend` if not).

- [ ] **Step 6: Look.** Open `http://localhost:5173/releases` and check: codes on one line for 3-4 destinations, a cancelled row's codes faint, "No destinations" unchanged.

- [ ] **Step 7: Commit** `feat(web): destination codes only on the releases list`
