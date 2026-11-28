---
version: 1
slug: "frontend-src-app-layout-tsx"
primary_target: "frontend/src/app/Layout.tsx"
related_targets: ["frontend/src/auth/LoginPage.tsx","frontend/src/auth/ChangePasswordPage.tsx","frontend/src/admin/users/UsersPage.tsx","frontend/src/admin/audit/AuditLogPage.tsx","frontend/src/admin/components/ComponentsPage.tsx","frontend/src/admin/destinations/DestinationsPage.tsx"]
---

# Surface: app shell + admin (sign-in, change password, users, audit log)

Mode: Operate. Desktop-first; must work at 1280px and stay usable at 1024px. Build path: code-led (no image generation).

Audience and job: Ops engineers (Release Admin) and engineering Team Leads (Contributor); Administrators manage users and read the audit trail. Daytime office, at a desk. Success: sign in, change a temporary password, administer users, and answer "who did what, when" from the audit log within seconds.

Brand commitments (user-pinned): Litmos palette — ink #291E51, violet #8233FF, yellow #FFC300, stone #F3F1EF / #E9E2DD, muted #4B4173; Poppins for UI, Noto Serif as the secondary voice. Text wordmark "Release Manager" (no company logo). Must not feel consumer/toy, flashy/decorated, or bare/unfinished.

Disciplines kept from declined challengers: numbers right-aligned in their columns (Poppins has no tabular figures, so alignment is on the right edge); destructive actions isolated and outline-until-focused; deactivated items desaturated in place, never hidden; times right-aligned tight to the margin.

Unresolved for later surfaces (Plan 3): release list/detail and runbook screens extend this world; status labels stay product words (Not started, In progress, Done, Skipped, Failed).

## Direction contract

AMENDMENT 2026-11-29 (user decision): position and sequence numbers are removed and must be avoided. No margin cue numbers, no event ids, no row positions. Where the contract below mentions numbered cues or a serif number column, read it as a sentence-led entry: the sentence heads the row, the meta line sits beneath it and the time is right-aligned. Noto Serif is for page titles only. Destinations are listed alphabetically, with no ordering.

THESIS: Every ordered thing is a numbered cue in a stage manager's calling script — sequence numbers stand in a serif margin column and the item that is "next up" is unmistakable. Refuses the category default of a grey admin table with a coloured pill per row.

OWN-WORLD: Warm stone ground #F3F1EF; white working panels with #E2DCD6 hairline borders, 10px radius, no shadows beyond a soft 0 1px 2px. Indigo #291E51 top bar and ink; violet #8233FF only for primary actions, selection and focus rings; brand yellow #FFC300 only for "current / next up" (nav underline, standby outline). Poppins for all UI at a 1.2 scale; Noto Serif 600 only for page titles and margin cue numbers. Poppins has no tabular figures: numbers stay proportional and align on the right edge of their column.

STORY: An Administrator signs in, is forced to change a temporary password if needed, lands on Home, creates and adjusts users without fear of locking out the last Administrator, and reads the audit log as a numbered script of exactly what happened, filtered to the person or action they care about.

FIRST VIEWPORT: (Audit log, 1440x900) 64px indigo top bar: wordmark left, text nav (Releases, Template, Components, Users, Audit log) with the current item underlined in yellow, signed-in user + role right. Below on stone ground, 32px gutters: Noto Serif page title "Audit log" with a one-line Poppins description and the filter row (user, action prefix, date range) beneath it. A white panel holds the event list: per row a 92px margin column with the event number in Noto Serif 26px violet, then the sentence-form event ("Tom Reid's role changed: Reader → Contributor") with "user.updated · by Priya Shah" beneath, and the time right-aligned (15px semibold, right-aligned, date under it). "Load more" closes the list. No primary button on this page.

FORM: Calling Script (stage manager's prompt book) — my top-ranked grounded candidate, chosen by the user as IMPECCABLE'S PICK over the assigned roll (#6, Results Desk). seed:42e467135dc13623. Signature interaction: the margin cue column — sequence numbers as the hierarchy, and (Plan 3) runbook steps moving standby (yellow outline) → go (indigo, yellow text) → done (time stamped). Motion grammar: 150–200ms state transitions only; new events from the 5 s refresh slide in under the filter row with a brief yellow cue highlight that fades; nothing animates under prefers-reduced-motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
