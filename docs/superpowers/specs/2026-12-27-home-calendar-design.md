# Home: a release calendar

Status: approved 2026-12-27

## Why

Home is a welcome line and links that repeat the top bar. The user finds it plain and asked for statistics such as open and completed releases. People open Home to see what is happening and what is next, so it should answer that, with the counts alongside.

## Goals

- Show which releases go where, and when, over three weeks.
- Show any release in progress with each destination's progress. A failed step is never hidden.
- Show each owner their open releases and what is missing from them.
- Show counts of releases by status, each leading to those releases.

## Non-goals

- Charts and trends (releases per month, average duration, failure rate): there is too little history yet.
- An activity feed.
- Changing dates from the calendar, or moving to other weeks.
- Fixing the top bar, which already runs off the edge on a phone.

## Approaches

The layout was chosen from three mockups: a list led by what is in progress, a board with a column per status, and a calendar. **The user picked the calendar.** Its cost is that quiet weeks look empty and that it needs a different form on a phone.

For the data:

- **A. Extend the releases list, chosen.** `GET /api/v1/releases` already sends each release's status, owner, component count, and each destination's planned date, status and step counts. Home needs two more fields. One request, one cache shared with the Releases page, and a team ships tens of releases a year.
- **B. A new endpoint for Home.** Smaller responses, but it repeats rules the page already has and adds a second thing to keep in step.

## The page, top to bottom

**Head.** "Welcome, {display name}", and Create release for people who can create one. It opens the New release form on the Releases page. The page links go.

**Counts.** One quiet row: open, in planning, ready, in progress, completed in the last 90 days. Open means planning, ready or in progress. Each is a link to the Releases page showing just those. Zeros are shown.

**In progress.** Only when something is. One row per release: its link and Status Pill, then each destination's code, step count and status. It links to the release's runbook.

**Next three weeks.** This week and the next two, starting on Monday.

- One entry per destination with a planned date: release link, destination code, and a Status Pill. The pill is the destination's own status while the release is in progress, and the release's status before that.
- Planning, ready and in progress releases only. Completed and cancelled ones are left out.
- Monday to Friday always show. Saturday and Sunday appear only when something is planned on one of them in these weeks.
- Today is marked "Today" in ink.
- A date before today whose destination isn't done says "Date has passed" in Warning Umber.
- Under the grid, when there are any: "Earlier dates that have passed" (before this week, not done) and "No date yet".
- With nothing planned in the three weeks, the grid is replaced by "Nothing is planned in the next three weeks."

**Your releases.** Open releases the signed-in person owns, soonest planned date first, then those without dates. Each shows its status and one line: in Planning, what is missing, in the words Mark ready uses (no components, no destinations, PRs not merged); otherwise its next destination date. Left out for people who own none.

**No releases at all.** The counts and calendar give way to the Releases page's empty message.

**On a phone** the grid becomes a list of only the days that have something, in date order.

## Releases page

It gains a status filter, kept in the address (`?status=`), so the counts have somewhere to lead: all, open, planning, ready, in progress, completed, cancelled. The completed count leads to `?status=completed&since=90d`, shown as "Completed in the last 90 days" with a way to clear it. It works alongside the version search.

## Data and rules

- `ReleaseSummaryOut` gains `completed_at` and `unmerged_pr_count`. The PR count follows Mark ready's rule: open or closed PRs only, and 0 when there is no GitHub token.
- No new permissions, no database change, no audit events: everything shown is already visible to anyone signed in.
- Planned dates are plain dates. They are compared as dates with the reader's local today, never converted through a timezone.
- The page refreshes on the releases list's existing timer. If a refresh fails, the page stays with a message and Retry.

## Accessibility

- The calendar is a table with day headings, and each day's date is read with its entries. The phone version is a list. Only one of the two is ever exposed.
- Every status is a Status Pill with its word. Yellow stays on In progress alone.

## Tests

- Backend: the two new fields, including no token, and a reopened release having no completion date.
- Frontend: week boundaries, weekends, past dates, no dates, daylight-saving weeks, a failed step, ownership, missing items, empty states, a failed refresh, and what each role sees.
- End to end: a release with dates appears on Home, and a count leads to the filtered list.

## Changed after trying it

The user asked for these on 2026-12-27, after using the page, and chose the arrows' place from mockups. Where they differ from the text above, these win.

- "Next three weeks" becomes "Release calendar", with arrows beside the title that move it a week at a time, the dates shown between them, and Today to return. The non-goal of moving to other weeks no longer applies.
- "Earlier dates that have passed" and "No date yet" go. Missed dates are found by moving back.
- Completed releases show on the calendar, so past weeks aren't empty. Cancelled ones show too, faded with a Cancelled pill, so nothing planned disappears without saying why. They were left out at first; the user chose this after review.
- The calendar doesn't say "Date has passed", and each status sits on the same line as its release and code.
- The week is kept in the address, so Back from a release returns to it.
- An empty calendar keeps its grid, so moving through quiet weeks doesn't jump. The list on narrow screens says "Nothing is planned in these weeks."

**In progress shows only the release and its status.** The user asked for its destinations to go. A failed step still shows on the calendar, on that destination's day, and on the release.

**Recent activity replaces Your releases.** The user asked for this and chose the layout grouped by day from two mockups. An activity feed is no longer a non-goal, and showing owners what their releases lack is no longer a goal: that is on the release itself.

- It lists the latest ten times a release was created, marked ready, moved back to planning, started, completed, reopened or cancelled, across every release. Smaller changes would push these off the list on release night, and stay in each release's History.
- `GET /api/v1/release-activity` reads the audit events already recorded, so it is full from the first day. Anyone signed in may read it. It sends display names, never usernames, and no reasons.
- `unmerged_pr_count` goes from the releases list, as nothing else used it.
- Days and times are the reader's own.

## Calls made in this document

These weren't discussed and can be changed: the In progress row above the calendar, weekends only when needed, 90 days for completed, and the status filter on the Releases page.
