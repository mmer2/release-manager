# Deployment order for components

Status: waiting for approval

## Why

Deploy steps in a new runbook are alphabetical, and a component added to a release later goes last. Neither says anything about which component has to go out before another. Administrators want to set that once, in one place, and have every new release start in the right order.

## Goals

- An Administrator sets the order components deploy in, on the Components page.
- Ordering is optional for each component. Those without a place follow today's rules, after the ordered ones.
- A release keeps the order that was in place when it was created. Later changes reach only releases created afterwards.

## Non-goals

- No dependencies between components, and nothing stops a step being recorded out of order.
- One order for every destination.
- Lists other than the runbook (a release's components, the New release form, release emails) stay alphabetical.
- No button to reapply the order to an existing release.

## Anti-goals

- Never move a step someone has already placed.
- No numbers to type, renumber or read. Order is shown by order alone (`DESIGN.md`).

## Approaches

**Where a component added to an existing release goes**

- **Its place in the release's saved order (chosen by the user, 2026-12-26).** Teams add components during the sprint, so the order holds however a release was put together.
- Always last, as today. Simpler, but most of the order would be lost.

**How the order is edited**

- **Drag rows in the Components table itself (proposed after a demo, 2026-12-26).** One list, in the order components deploy.
- A separate "Deployment order" list under the table. The user turned this down after seeing a demo: it repeats the table.
- A number on each component's form. Quick to build, but numbers clash, need gaps, and putting something in the middle means editing several components.

**How a release remembers it** (builder's choice)

- **Copy the whole order onto the release when it is created.** This covers components that aren't in the release yet.
- Copy each component's place when it joins the release. That would pick up later changes, which breaks the point-in-time rule.

## Design

### Setting the order

The Components table is listed in deployment order, in two groups:

```
    Name             Deployment method   Team        Status
Set order  Deployed first, from top to bottom
 ↕  Identity API     Azure DevOps        Platform    Active     Edit
 ↕  Billing API      Azure DevOps        Payments    Active     Edit
No set order  Deployed after these, alphabetically
 ↕  Notifications    Azure DevOps        Messaging   Active     Edit
 ↕  Search           Azure DevOps        Discovery   Active     Edit
```

- Drag a row within "Set order" to change its place, up across the line to give it one, and down across the line to take it away. "No set order" is always alphabetical, so dragging within it changes nothing.
- Dragging works by mouse, touch or keyboard, with announcements like the runbook template's that also say which group the row is in.
- With nothing ordered, the first group reads "None yet. Drag a component here to deploy it first." A new component starts with no set order.
- Searching shows matches as one alphabetical list without groups or handles, since a partial list can't be ordered. Clearing the search brings them back.
- Dragging is held while a component's form has unsaved edits, as on the runbook template.
- Each drop saves straight away. If someone else changed the order first, the change is refused with the usual "changed by someone else" message and a Reload button.
- An archived component keeps its place, faded, with its Archived status, so restoring it restores its place. It can't be added to a release, so it never appears in a new runbook.
- Only people who can manage the component list (Administrators) can change it. The server enforces this.
- Each change writes one audit event with the order before and after. A change that alters nothing writes none.
- The page's lede says what the order does: new releases start with it and existing releases don't change.

### What a release does with it

- Creating a release saves the current order on it, whether or not its components are chosen yet.
- When a destination's runbook is generated, at creation or later, its Deploy steps follow the saved order. Components without a place come after, alphabetically.
- When a component with a place joins a destination later, by being added or by having its destinations changed, its Deploy step goes:
  1. below every Deploy step for a component that comes earlier in the order,
  2. below every step in the Deployment phase that has already been started,
  3. and, from there, just above the first Deploy step for a component that comes later in the order or has no place. If there is none, it goes last.
- A component without a place goes last, as today.
- No other step changes its order. Steps people added by hand, and steps they moved, stay where they were put.

### Existing releases

They have no saved order and behave exactly as today, including for components added to them from now on.

### Data and API

- A new migration adds a nullable place to `component`, and a list of component ids to `release` that defaults to empty. No existing row changes meaning, and the previous app version keeps working during a deploy.
- One route replaces the order. It takes the new list and the list the person was looking at, like the runbook template's reorder, and refuses with `stale_row_version` if they no longer match. Components in the API say what place they have.
- It doesn't change a component's `row_version`, so reordering never blocks someone editing a component.

## Testing

- Backend: a new release with all, some and no components ordered; a destination added after the order changed; late components going before, between and after others; a late component when a later step has started; hand-moved and ad hoc steps left alone; a limited component given another destination; existing releases unchanged; permission, stale save, unknown or repeated ids, archived components, the audit event and the no-change case; the migration both ways.
- Frontend: ordering, giving and taking away a place by keyboard, stale save, archived row, nothing ordered, no handles while searching, held while a form has edits, focus staying on the moved row's handle.
- End to end: set an order, create a release, change the order, add a component to the first release, and check both runbooks.

## Left to the builder

Column and route names, how the drag code is shared with the runbook template, and exact spacing.
