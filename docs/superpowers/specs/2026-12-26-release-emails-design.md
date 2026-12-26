# Release emails: telling people where a release stands

Status: approved 2026-12-26

## Why

Releases are run from an Excel worksheet today, and the release owner tells everyone by hand: other teams, support and other stakeholders. As releases move into the app, those people should hear about a release from the app, without having to open it and without the owner having to remember.

## Goals

- The same group hears about every release, whether or not they have an account.
- They are told when a release is created, ready, moved back to planning, or cancelled.
- The release owner can see whether an email went out, and tell people another way if it didn't.

## Non-goals

- No teams, and no choosing recipients for one release. The user confirmed the group is the same every time.
- No Teams or Slack post, no calendar file, no release night emails (destination done, step failed), and no per-person choice of emails. All can come later.
- No email when a Ready release's dates or components change, when a release starts or completes, or when it is reopened.
- The owner still sends the calendar invite.

## Anti-goals

- An email problem never stops, slows or undoes a change to a release.
- Recipients never see each other's addresses, and people who can view a release don't see the list.
- Nothing is ever recorded as sent when it wasn't.

## Approaches

- **A. One list for everything (chosen).** An Administrator keeps the addresses in System settings. Smallest to build, and works for people without accounts. Every address hears about every release.
- B. The list, plus an address for each team, emailed when its components are in the release. More precise, but needs a managed list of teams. It can be added on top of A.
- C. The owner picks people for each release. Flexible, but a chore every time and easy to get wrong.

B was the first suggestion. The user picked the four emails and the list on 2026-12-26, after confirming that every release goes to the same group.

## Design

### The four emails

| Sent when | Subject | Says |
|---|---|---|
| A release is created | Release 2931 has been created | version, owner, who created it |
| It is marked ready | Release 2931 is ready | version, owner, destinations with dates, components |
| It is marked ready again | Release 2931 is ready again | the same |
| It moves back to planning | Release 2931 is back in planning | who moved it, the owner to ask, and "Don't rely on the earlier dates until you hear it's ready again." |
| It is cancelled, from any status | Release 2931 has been cancelled | who cancelled it, the reason, the owner |

- Every email links to the release. Opening it needs an account, so the email must make sense without the link.
- Destinations are listed by name with their code, and either the planned date ("12 Jan 2027") or "No date yet". Dates are plain dates and never pass through a timezone.
- Components are listed by name, with their team if set, and their destination codes if they don't go everywhere ("EU, US only"), or "no destinations" when they go to none. With none, the email says "No components have been added." or "No destinations have been added."
- "Ready again" means the release's history already holds an earlier Mark ready.
- Plain text, and HTML laid out like the app: the indigo bar, the release's Status Pill, the headline, labelled people and reason, and rows for destinations and components, with one button and a line saying why the reader got it. Tables and inline styles only, and no images, since mail clients drop or block the rest. Names and the cancel reason are escaped.

### Who gets them

- Every address on the list, plus the release owner if their account is active and has an email. An address is only emailed once.
- One separate email per address.
- **An empty list turns release emails off**, the owner's included. It starts empty, so deploying this sends nothing.

### System settings

- A new **Release emails** section after Email, for Administrators (`manage_system`): one text box, one address per line, with Save and Cancel. Hint: "Everyone here is emailed when a release is created, ready, back in planning or cancelled. Leave it empty to send none."
- While email isn't set up, the section says "Nothing is sent until email is set up." The list can still be saved.
- Addresses are trimmed, lower-cased and de-duplicated. Up to 50. A bad one is named: "“support@” isn't an email address."
- Stored as a list on the existing `system_settings` row, in a new migration, defaulting to empty. It shares that row's `row_version`, so a stale save is refused like the others.
- One new route, `PUT /api/v1/system-settings/release-emails`. It writes one audit event, `release_emails.updated`, with the addresses added and removed. A save that changes nothing writes none.

### Sending

- The emails are written inside the request, so they say what was true at that moment. They are sent after the change is committed and the response has gone, as password reset does.
- Sending is paced to stay under the email provider's rate limit, with one retry when the provider says "too many". When the provider doesn't answer three times in a row, the rest are given up and counted as not sent, so a provider that is down doesn't hold a worker for minutes. An address the provider refuses doesn't count towards that: the others are still tried.
- When it finishes, one event with no actor is written to the release's history, `release.email_sent`, holding which email it was, how many were sent, and which failed. Failed addresses are masked (`s***@example.com`), in history and in logs.
- History reads:
  - "Ready email sent to 6 addresses"
  - "Ready email sent to 5 of 6 addresses. Not sent to s***@example.com."
  - "Ready email not sent: email isn't set up"
- With an empty list, nothing is sent and nothing is recorded.
- "Sent" means the provider accepted it. A bounce later isn't seen by the app.

### Known limits

- If the app restarts while sending, for example during a deploy, the remaining emails are lost and history has no line for them. A queue would fix this and isn't worth it for a few emails a week.
- Mark ready acts at once when there is nothing to flag, so a mis-click now emails everyone, and undoing it emails them again. Accepted rather than adding a confirmation to every release.
- Amazon SES only sends to verified addresses until AWS lifts its sandbox. Those show in history as not sent.

### Documents

- PRODUCT.md: email is also used for release emails.
- DESIGN.md: the Release emails section.

## Testing

- Backend: each email's content, including no date, no components, limited components, and a name and reason containing HTML; ready against ready again; who is emailed (list, owner, duplicates, an inactive owner, one with no address); empty list; email not set up; some and all failing; the rate limit retry; a failed email leaving the release change in place; nothing sent when the change is refused; addresses masked; the settings route's permission, validation, stale save and audit event; the migration both ways.
- Frontend: the settings section (save, cancel, a bad address, stale, email not set up) and the three history wordings.
- E2E: save a list, create a release, mark it ready, and see the history line. The E2E stack has no email provider, so that line is the "not set up" one.

## Calls made while writing

Agreed with the user: the four moments, the one list in System settings, the owner always included, "ready again", and a failed email showing in history.

Raised when the design was handed over, and approved with it: an empty list turning off the owner's email too, the limit of 50, no email on reopening, giving up when the provider doesn't answer, and history hiding full addresses.

Tightened while planning: giving up counts only a provider that doesn't answer, not refused addresses.

Added after review: emails go out one at a time, in the order their changes were made, so a release marked ready and moved straight back never tells anyone "ready" last.
