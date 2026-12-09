# Component team: design

## Intent

Each component in the catalogue records the dev team responsible for it, so anyone looking at the catalogue or at a release can see who owns each component. It is for reading only: it does not filter, group, or control permissions.

## Goals

- An optional **Team** on every component, set in the Admin → Components form.
- The team shows in the Admin components table and on each component in a release's component list.
- Team names stay consistent without a separate admin list.

## Non-goals

- No Teams admin page, no team table, and no renaming a team in one place (approach B, not chosen).
- No filtering or grouping by team, and no permissions by team.
- No team stored on the release entry. A release always shows the catalogue's current team.

## Approaches

- **A. Free text on the component, with suggestions (chosen).** One column. The form suggests names already in use, and the server reuses an existing spelling that differs only in capitals. Renaming a team means editing each of its components, which is acceptable for a catalogue of about 14.
- **B. A managed Teams list.** A new table and admin page, with components choosing their team from a dropdown. Names are always consistent and a rename is one edit, but it is about three times the work for a label. Moving to it later is a straightforward migration.
- Hard-coding a fixed team list in the code was ruled out, because teams change.

## Design

**Data**
- `component.team`: `String(60)`, NOT NULL, default `""`. An empty string means no team, matching how `description` is stored. Alembic migration: existing rows get `""`.

**API**
- `CreateComponentRequest.team: str = ""` and `UpdateComponentRequest.team: str | None` (omit to leave unchanged; null rejected as for the other fields; `""` clears it).
- Trim surrounding whitespace and fold internal runs of whitespace to one space. Max 60 characters.
- On save, if another component, archived ones included, already uses the same team ignoring case, store that existing spelling.
- `ComponentOut` and `EntryComponentOut` gain `team: str`.
- The component's audit entries include `team` changes, in the same way as the other fields.
- Regenerate the frontend API types.

**UI**
- **Component form (revised 2026-12-09):** Team is a dropdown below Deployment method: "No team", then every team already used in the catalogue (archived components included, one spelling each, A–Z), then "New team…". Choosing "New team…" reveals a "New team name" text box beneath, focused, with the hint "Creates a team other components can use." Saving with "New team…" chosen and an empty name shows "Enter a team name." on that box. Editing a component preselects its current team.
  - Why not free text with suggestions (the first version): the browser's suggestion list only shows names matching what is already typed, so an existing team hid the others, and nothing showed that a new team was being created.
  - Why not a custom type-to-search box: it needs keyboard and screen-reader handling built by hand for little gain with a handful of teams.
- **Re-spelled team:** when the saved team's spelling differs from what was typed (another component already uses that team with different capitals), the page notice says so, for example `Billing API was saved. Its team is “payments”, the spelling other components already use.` Re-casing a team shared by several components therefore means clearing it on the others first; that is accepted for a catalogue this size.
- **Admin components table:** a Team column. Unset shows the same dimmed "Not set" as an unset deployment method. The audit history also shows a cleared team as "Not set".
- **Release component list:** the team leads the meta line under the component name, for example `Payments · Added by Sam · 6 Dec · All destinations`. When the team is unset it is left out rather than showing a dash.

**Tests**
- Backend: create and update with a team; trim and length checks; reusing an existing spelling ignoring case (including an archived component's); clearing with `""`; the audit entry; the migration default.
- Frontend: the Team dropdown's options, choosing an existing team, "New team…" with its name box and empty-name error, "No team" clearing it; the table column with a team and unset; the release meta line with a team and unset.
- E2E: extend the existing component path to set a team and see it on a release.

## Left to the builder (my calls)

- The 60-character limit and the exact place of the field in the form.
- Leaving the team out of the release's "Add component" picker. It can be added later if leads find it hard to spot their components.
- Visual details go through the impeccable skill and follow DESIGN.md.
