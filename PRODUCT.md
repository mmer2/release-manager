# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Chosen by the user: FastAPI backend, PostgreSQL, and a React + TypeScript single-page app built with Vite. It ships as one container image with Docker Compose for local development, and CI runs on GitHub Actions. It is deployed on Render (merging to `main` deploys and runs migrations), but the image must stay able to run on any host. See `docs/superpowers/specs/2026-11-27-release-manager-design.md`.

## Users

Primary users are Ops engineers, who create releases and work through the runbook in each region on release night, and engineering Team Leads, who add their team's components to a release during the sprint and complete engineering steps such as finalising the merge. QA does not use the app today. Everyone else reads.

## Product Purpose

Release manager replaces a per-sprint spreadsheet that is copied from a template. Its tabs are an overview, the component list and the runbook. The sheet formats detailed instructions badly, makes people type components in by hand, and is clumsy to work in. Release manager lets engineering teams manage the release lifecycle in one place. A team member creates a release, defines the components (applications or services) deployed in it and the destinations (for example regions) they go to, and follows a runbook of the steps needed to complete the release. Success means a release owner can see at any moment what a release contains, where it is going, and which steps are done for each destination.

## Positioning

A release is a first-class object here, not a by-product of a ticket board, a Git tag, or a pipeline run. Release, components, destinations, and runbook are modelled together, and runbook progress is tracked separately for each destination.

## Operating Context

- Used during release planning and live during a release, while steps are carried out by hand in other systems.
- The runbook is a manual checklist. People carry out each step outside the app and record the result in it.

## Capabilities and Constraints

Domain terms:
- **Release:** a planned deployment event that contains components and targets destinations.
- **Component:** an application or service deployed as part of a release.
- **Destination:** where a release is deployed, such as a region.
- **Runbook:** the ordered list of steps required to complete a release.

Confirmed for v1:
- Create releases and define their components and destinations.
- Home shows what is running, a three-week calendar of planned destinations, recent activity across every release, and counts of releases by status. The calendar only shows dates; they are changed on the release.
- Runbook steps are a manual checklist; progress is tracked per destination.
- Works standalone: everything can be entered by hand, and integrations are optional.
- GitHub (optional, set up by an Administrator): shows whether a release's PRs are merged, and can find PRs from the release's branch in its components' repositories and in a list of repositories every release checks. PR status is shown, never enforced.
- Azure DevOps: a Deploy step can hold a link to its pipeline. The app does not run pipelines or read their results. There is no Jira, Teams or Slack integration.
- Email (Resend or Amazon SES, set up by an Administrator) is used for password reset links, test emails and release emails. Release emails go to one list of addresses, which need no accounts, and to the release's owner when a release is created, marked ready, moved back to planning or cancelled. A release's history shows what was sent.
- Fixed roles: Administrator (users, the global runbook template, the component and destination lists, full access), Release Admin (create and manage releases and their runbooks), Contributor (add components and record runbook steps), and Reader (read-only). There are no sign-offs: one person who manages releases marks a release ready, and its runbook can't be recorded until then. Marking it ready also settles its plan: details, PRs, destinations, components and runbook can't be changed unless it is moved back to planning, which keeps the steps already recorded. While it is in progress a forgotten step can still be added and a pipeline link changed.
- Username/password sign-in with no public sign-up. Administrators create accounts.
- A complete, append-only audit trail of who did what and when, visible to Administrators only. Each release also has its own history, visible to everyone who is signed in.
- One global runbook template. Every template step is copied into the runbook of each destination on a release, along with a Deploy step for each component going there. Administrators can give components a deployment order; a new release copies it, its Deploy steps follow it, and later changes to the order never reach a release that already exists.
- One person drives each runbook. Others watch, and the page refreshes regularly rather than pushing live updates.

Open decisions:
- Single sign-on and two-factor login.
- Further integrations (Jira, Teams/Slack).
- Deferred spreadsheet tabs: prod secret config changes, Jira tickets, sanity-check services, QA-tenant feature toggles.

## Evidence on Hand

A real release workbook was shared during the interview (kept outside the repo). It shows the current process: version, branch, PR links, a team-maintained component list, a component catalogue of about 14 services, and a roughly 20-step runbook repeated for each of EU, AU and US, with steps owned by Ops, ENG, QA or ALL. Its real internal URLs, IPs and tenant IDs must not be committed; sample data is made up. There are no customers, testimonials or metrics, and none should be invented.

## Product Principles

1. **The release is the unit of truth.** Every view answers what is in this release, where it is going, and how far along it is.
2. **Per-destination honesty.** Never roll progress up so far that one destination's incomplete or failed step is hidden.
3. **Built for the live moment.** Recording a runbook step mid-release must be fast and unambiguous, because the user's attention is on the deployment.
4. **Standalone first.** v1 must be useful with hand-entered data and must not assume integrations exist.
