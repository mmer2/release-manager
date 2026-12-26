# Deployment order for components

Status: approved 2026-12-26

## Why

Deploy steps in a new runbook are alphabetical, and a component added to a release later goes last. Neither says anything about which component has to go out before another. Administrators want to set that once, in one place, and have every new release start in the right order.

## Goals

- An Administrator can give any component a deployment order, on the Components page, and see every component's at a glance.
- Ordering is optional for each component. Those without a place follow today's rules, after the ordered ones.
- A release keeps the order that was in place when it was created. Later changes reach only releases created afterwards.

## Non-goals

- No dependencies between components, and nothing stops a step being recorded out of order.
- One order for every destination.
- Lists other than the runbook (a release's components, the New release form, release emails, the Components table) stay alphabetical.
- No button to reapply the order to an existing release.

## Anti-goals

- Never move a step someone has already placed.

## Approaches

**Where a component added to an existing release goes**

- **Its place in the release's saved order (chosen by the user, 2026-12-26).** Teams add components during the sprint, so the order holds however a release was put together.
- Always last, as today. Simpler, but most of the order would be lost.

**How the order is edited**

- **A Deployment order field on each component, with a column in the table (chosen by the user, 2026-12-26, after trying demos of the other two).** It saves with the component, like every other field. Putting something in the middle can mean changing several numbers; letting components share a number, and leaving gaps such as 10, 20, 30, keeps that rare.
- A separate "Deployment order" list to drag. Turned down: it repeats the table.
- Dragging rows in the Components table. Turned down in favour of the field.

`DESIGN.md` says not to show position numbers. This is a value a person sets, not a row's position, and the user asked for it, so `DESIGN.md` and the matching rule in `AGENTS.md` get that exception for this field and column only. Runbooks and other lists still show no numbers.

**How a release remembers it** (builder's choice)

- **Copy the whole order onto the release when it is created.** This covers components that aren't in the release yet.
- Copy each component's place when it joins the release. That would pick up later changes, which breaks the point-in-time rule.

## Design

### Setting the order

- **Field:** "Deployment order" in the Add and Edit component forms. Optional. A whole number from 1 to 999; anything else is refused with "Enter a whole number from 1 to 999, or leave it empty." The hint reads "Lower numbers deploy first. Leave empty for no set order." Emptying it takes the order away.
- **Column:** "Deployment order" in the Components table, after Deployment method: the number, right-aligned, or "Not set" in the muted style the other columns use. The table stays alphabetical.
- Components may share a number. They deploy alphabetically among themselves.
- An archived component keeps its number. It can't be added to a release, so it never appears in a new runbook.
- It follows the rules the other fields have: Administrators only, refused if someone else changed the component first, and recorded in the component's audit event ("Billing API's deployment order changed: 2 → 3").

### What a release does with it

- Creating a release saves every component's deployment order on it, whether or not its components are chosen yet.
- When a destination's runbook is generated, at creation or later, its Deploy steps go by the saved numbers, lowest first, then alphabetically where numbers match. Components without a number come after, alphabetically.
- When a component with a saved number joins a destination later, by being added or by having its destinations changed, its Deploy step goes:
  1. below every Deploy step for a component that comes earlier (a lower number, or the same number and earlier in the alphabet),
  2. below every step in the Deployment phase that has already been started,
  3. and, from there, just above the first Deploy step for a component that comes later or has no number. If there is none, it goes last.
- A component without a saved number goes last, as today. That includes one created, or given its number, after the release was.
- No other step changes its order. Steps people added by hand, and steps they moved, stay where they were put.

### Existing releases

They have no saved order and behave exactly as today, including for components added to them from now on.

### Data and API

- A new migration adds a nullable deployment order to `component`, limited to 1 to 999, and the saved numbers to `release`, defaulting to none. No existing row changes meaning, and the previous app version keeps working during a deploy.
- The existing create, update and list component routes carry the field. In an update, leaving it out keeps it and sending null clears it. There are no new routes.

## Testing

- Backend: a new release with all, some and no components ordered, and with shared numbers; a destination added after the order changed; late components going before, between and after others; a late component when a later step has started; hand-moved and ad hoc steps left alone; a limited component given another destination; existing releases unchanged; setting, changing and clearing the number; numbers out of range; the audit event and the no-change case; the migration both ways.
- Frontend: the column with and without a number, setting it when adding, changing and clearing it when editing, the error for a bad number, and how the audit log words it.
- End to end: set an order, create a release, change the order, add a component to the first release, and check both runbooks.

## Left to the builder

Column names, how the saved numbers are stored, and exact spacing.
