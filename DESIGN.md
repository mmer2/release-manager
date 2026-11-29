---
name: Release Manager
description: A stage manager's calling script for release work, in the Litmos palette.
colors:
  ink: "#291e51"
  violet: "#8233ff"
  violet-strong: "#6a1fe0"
  yellow: "#ffc300"
  yellow-tint: "#fff4cc"
  stone: "#f3f1ef"
  stone-deep: "#e9e2dd"
  panel: "#ffffff"
  hairline: "#e2dcd6"
  muted: "#4b4173"
  faint: "#615989"
  on-ink: "#ffffff"
  on-ink-muted: "#d6d0e8"
  danger: "#b3261e"
  danger-strong: "#8f1e18"
  danger-tint: "#fcedeb"
  danger-line: "#e8b4ae"
  warning: "#7a4f00"
  success: "#1f6b3a"
typography:
  headline:
    fontFamily: "Noto Serif, Georgia, serif"
    fontSize: "2.074rem"
    fontWeight: 600
    lineHeight: 1.2
  wordmark:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 600
  title:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.35
  body:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
  clock:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
  caption:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: "ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "10px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
components:
  topbar:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    height: "64px"
    padding: "0 32px"
  button-primary:
    backgroundColor: "{colors.violet}"
    textColor: "{colors.on-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.violet-strong}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 20px"
    height: "44px"
  button-small:
    padding: "0 16px"
    height: "36px"
  button-onbar:
    backgroundColor: "transparent"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "36px"
  button-danger-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "36px"
  button-danger-quiet-hover:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    padding: "0 20px"
    height: "44px"
  button-danger-hover:
    backgroundColor: "{colors.danger-strong}"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "44px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.md}"
  form-alert:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    rounded: "{rounded.sm}"
    padding: "12px 16px"
  code-inline:
    backgroundColor: "{colors.stone-deep}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.1em 4px"
  code-block:
    backgroundColor: "{colors.stone-deep}"
    textColor: "{colors.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.sm}"
    padding: "12px 16px"
  drag-handle:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    size: "36px"
  step-row:
    backgroundColor: "{colors.panel}"
    padding: "16px 24px"
  confirm-strip:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    padding: "12px 24px"
---

# Design System: Release Manager

## Overview

**Creative North Star: "The Calling Script"**

Every entry is a line in a stage manager's prompt book. The sentence of what happened (or what to do) heads the entry, its detail reads beneath it, and the time sits tight to the right margin. Order is carried by the order of the lines alone; nothing is numbered. The item that is current or next up is unmistakable, because it is the only thing allowed to wear brand yellow. The system refuses the category default of a grey admin table with a coloured pill on every row.

The world is constrained by the user-pinned Litmos brand: deep indigo ink, electric violet, brand yellow and two warm stones, with Poppins as the working face. Inside that brand the prompt book supplies the structure: warm stone ground, white working panels with hairline borders, dashed rules between entries like ruled script paper, and a quiet serif voice (Noto Serif 600) that speaks only for page titles. Density is office-desk operational: desktop-first, comfortable at 1280px, still usable at 1024px.

The tone is calm and procedural, never decorated. Colour is spent on meaning: violet for what you can act on, yellow for where you are, red for what can hurt, and text for everything else. The wordmark is text only ("Release Manager"); there is no company logo.

Provenance: Calling Script was a grounded candidate chosen by the user over the assigned catalog roll (seed:42e467135dc13623), so this file carries no catalog `world:` key.

**Key Characteristics:**
- Sentence-led entries: the sentence in Poppins 500 heads each entry, meta beneath, time right-aligned; no position or sequence numbers.
- Indigo top bar; stone ground; white panels with hairline borders and a near-invisible shadow.
- Violet for primary actions, selection, focus and caret. Yellow only for "current / next up".
- Dashed hairline rules between entries; solid hairlines only for structural edges.
- Destructive actions outline-only at rest: account actions isolated in a separate danger group; in list rows a quiet Remove beside Edit, confirmed in a full-width strip under the row.
- Deactivated items stay in place, desaturated, with their status in words.
- Times right-aligned to the margin; numbers proportional (Poppins has no tabular figures).

## Colors

A warm-stone ground under deep indigo ink, with one electric accent for action and one bright accent for position.

### Primary
- **Litmos Violet** (violet): primary buttons, focus rings (2px, 2px offset), text selection, input caret, the underline of the selected Write / Preview tab, and the outline of a step row while it is carried. One primary button per page at most.
- **Pressed Violet** (violet-strong): hover state of the primary button and of index links; links inside Markdown instructions and text buttons such as "Show instructions".

### Secondary
- **Brand Yellow** (yellow): the 2px underline on the current nav item. In Plan 3, the standby outline of the next-up runbook step.
- **Cue Light** (yellow-tint): the 1.2s background fade on audit events that arrive on refresh.

### Neutral
- **Prompt-Book Indigo** (ink): body text, headings, the top bar background, the select chevron and date-picker icon.
- **Muted Indigo** (muted): secondary text such as ledes, hints, table headers, event meta lines (8:1 on stone).
- **Faint Indigo** (faint): tertiary text such as the date under a time, deactivated rows, and resting input borders (5.6:1 on white).
- **Warm Stone** (stone): page ground, and the background of expanded edit rows inside a table.
- **Deep Stone** (stone-deep): skeleton bars, scrollbar thumb, and the fill behind inline code and code blocks.
- **Paper White** (panel): working panels and inputs.
- **Hairline** (hairline): panel borders, quiet-button borders, dashed rules between entries.
- **On-Ink** (on-ink) and **On-Ink Muted** (on-ink-muted): primary and secondary text on the indigo bar.

### State
- **Danger** (danger, danger-strong, danger-tint, danger-line): destructive buttons, field errors, form alerts, and the remove confirm strip under a list row.
- **Warning Umber** (warning): the "Locked until" status text. It is a dark umber, never the brand yellow.
- **Success Green** (success): the transient confirmation notice above a list.

### Named Rules
**The Stage-Light Rule.** Yellow means "current / next up" and nothing else: the current nav item, the arrival cue on new events, and (Plan 3) the standby step. Warnings, highlights and decoration never borrow it.

**The One Voice Rule.** Violet marks what you can act on or what has focus. A page carries at most one filled violet button; every other action is a quiet outline.

## Typography

**Display Font:** Noto Serif 600 (with Georgia, serif)
**Body Font:** Poppins 400 / 500 / 600 (with system-ui, sans-serif)
**Label/Mono Font:** the platform monospace stack (ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace), for code inside Markdown only

**Character:** Poppins does all the work; Noto Serif is the stage manager's hand, appearing only where the script names a page. Poppins and Noto Serif are self-hosted (the CSP is default-src 'self'); the code face is the platform's own monospace, so nothing extra loads. The scale is a 1.2 ratio from 1rem.

### Hierarchy
- **Headline** (Noto Serif 600, 2.074rem, 1.2): page titles only, balanced wrap.
- **Wordmark** (Poppins 600, 1.2rem): "Release Manager" in the top bar.
- **Title** (Poppins 500, 1rem, 1.35): the sentence that heads an audit entry, names in tables, index links.
- **Body** (Poppins 400, 1rem, 1.5): default text.
- **Body Small** (Poppins 400, 0.875rem): ledes (max 65ch), table cells, nav links, meta lines.
- **Label** (Poppins 500, 0.875rem): field labels and button text.
- **Clock** (Poppins 600, 0.9375rem): event times, right-aligned, never wrapping.
- **Caption** (Poppins 400, 0.75rem, 1.4): hints, field errors (500), the date under a time; table column headers use it at 600 in muted; the Write / Preview tabs use it at 500.
- **Code** (platform monospace 400): inline code at 0.9em of the surrounding text on a deep-stone fill; code blocks at 0.875rem. Only inside rendered Markdown.

### Named Rules
**The Single Serif Rule.** Noto Serif appears in one place only: page titles. Everything else, including empty states, dialog titles and the sentences of audit entries, is Poppins.

**The Proportional Numerals Rule.** Poppins ships no tabular figures (verified), so numerals are proportional. Alignment comes from layout instead: times and other figures that must line up are right-aligned. Do not promise "tabular everywhere".

## Layout

A single column under a 64px indigo top bar: wordmark left, text nav after it, signed-in user and role with a Sign out button pushed right. The page container is max 72rem, centred, padded 40px top, 32px sides, 48px bottom; at 64rem and below the bar and page side padding drop to 20px, the nav gap tightens to 16px, and the role stacks under the user's name in caption size, right-aligned, so the nav keeps one row at 1024px.

A page opens with a page head: serif title and one-line lede on the left, the page's single primary action on the right (wrapping beneath on narrow widths). Filters sit in a wrapping row of fields beneath it. The working content is one white panel.

The audit entry row is a grid with no number column: the sentence spans the width as the row header, the meta fields (event code, actor, subject) sit on the line beneath, any field changes beneath those, and a 168px time column (144px at 64rem and below) stands right-aligned beside all of them. Rows are padded 16px by 24px (16px sides at 64rem and below) and separated by dashed hairlines.

The runbook template stacks its phases in run order, 32px apart, each a heading over one panel. The step row is a three-column grid with no number column: a 36px handle, the sentence and its instructions (instructions capped at 72ch), and the actions at the right edge, 16px apart, padded 16px by 24px (16px sides at 64rem and below).

Spacing runs on a 4px base (4, 8, 12, 16, 20, 24, 32, 40, 48). Forms stack fields 20px apart; inline edit forms tighten to 16px and lay fields in an auto-fit grid of min 14rem columns.

## Elevation & Depth

Flat, layered by tone. Depth comes from white panels on stone ground with a 1px hairline border; the only shadow is a barely-there lift under panels. Nothing elevates on hover. Expanded edit rows recess into stone rather than rise. A step row being carried by drag borrows the panel lift and a 1px violet outline; it gets no shadow of its own.

### Shadow Vocabulary
- **Panel lift** (`box-shadow: 0 1px 2px rgb(41 30 81 / 0.08)`): every white panel, and a step row while it is carried; nothing else.

### Named Rules
**The Paper Rule.** Surfaces are sheets of paper on a desk, not cards in the air. No shadow beyond the panel lift, no hover elevation.

## Shapes

Gently rounded and consistent: panels at 10px, every control (buttons, inputs, text areas, selects, alerts, skeleton bars, code) at 6px. Borders are 1px. Dashed hairlines divide entries within a list (ruled script paper); solid hairlines mark structural edges such as table headers and the top of the danger group, and a solid danger-line rule opens the remove confirm strip. The current nav item is marked by a 2px bottom border, not a shape.

## Components

### Buttons
Calm and rectangular; one filled button per context.
- **Shape:** gently rounded (6px), 44px tall, 20px side padding, Poppins 500 at 0.875rem.
- **Primary:** violet fill, white text; hover deepens to violet-strong. 160ms ease-out transitions on colour and border.
- **Quiet:** transparent with a hairline border and ink text; hover turns the border ink. Used for Cancel, Edit, Load more, Clear filters.
- **Small:** 36px tall, 16px padding, for row and danger-group actions.
- **On-bar:** transparent with a 35% white border on the indigo bar (Sign out); hover brightens the border to white.
- **Danger quiet:** muted text on a hairline outline at rest, so it never pulls the eye; on hover or focus it turns red, gains the danger tint and a red border.
- **Danger:** red fill, white text, deepening on hover. Only for the confirming step of a destructive action (Reset password submit, and Remove in the remove confirm strip).
- **Text:** no box; Poppins 500 at 0.875rem in violet-strong, underline appearing on hover. For in-row disclosure ("Show instructions" / "Hide instructions").
- **Busy:** buttons stay focusable with aria-disabled and drop to 60% opacity with a progress cursor; the label changes ("Saving", "Removing").
- **Held:** a control refused because unsaved edits are open keeps the 60% opacity but takes a `not-allowed` cursor; `progress` stays for a write in flight. The reason is given by the held caption it points at.

### Inputs / Fields
- **Style:** white fill, 1px faint border, 6px radius, 44px tall, 12px padding. Label above in Poppins 500 0.875rem; hint below in caption muted.
- **Hover / Focus:** border goes ink on hover; on focus the border turns violet and the violet focus ring sits flush (offset 0).
- **Error:** red border, red caption error message (500) under the field; a form-level alert is a danger-tint box with a danger-line border.
- **Selects:** same vocabulary, native appearance removed, ink chevron drawn at the right. Date inputs draw their calendar icon in ink.
- **Text areas:** the input vocabulary grown to at least 5.5rem, 8px by 12px padding, body-small text, vertical resize only.
- **Write / Preview tabs:** a Markdown field carries two text tabs at the right of its label row, 16px apart, in caption at 500, muted; hover goes ink; the selected tab is ink with a 2px violet underline. Never yellow: selection is not "current / next up". The preview is a white box with a hairline border, 6px radius and 12px by 16px padding; with no source it reads "Nothing to preview." in faint.

### Navigation
- **Style:** text links at 0.875rem in on-ink-muted, spaced 24px, stretching the full bar height.
- **Hover:** text brightens to white.
- **Current:** white, weight 600, with a 2px brand-yellow underline at the bar's bottom edge.

### Panels and Tables
- **Panel:** white, 1px hairline border, 10px radius, panel lift.
- **Data table:** 0.875rem cells, 12px by 16px padding; column headers at caption 600 in muted over a solid hairline; dashed hairlines between rows; the actions column (header and cells) is right-aligned. An expanded edit row sits on stone with 20px by 24px padding.
- **Status:** written words, weight 500 (Active, Deactivated, Locked until…), with a muted caption note under it (Temporary password). No pills, no dots.

### The Sentence-Led Entry (signature)
Each audit event is one entry, headed by its sentence in Poppins 500 ("Priya Shah signed in"), which is also the row header for assistive tech. The event code, actor and subject sit beneath it in muted body-small separated by decorative middots; field changes list beneath those as "field: from → to". The time is right-aligned in clock type with the day beneath it in faint caption. Entries are separated by dashed hairlines and carry no number. New entries that arrive on refresh fade from cue-light yellow to transparent over 1.2s; under reduced motion they simply appear.

### Danger Group
Account-level actions that act at once (Deactivate, Reset password) live in their own group inside the edit panel: 32px below Save / Cancel, above a solid hairline, as small danger-quiet buttons. Reversals (Reactivate) are ordinary quiet buttons. A user cannot reach these actions for themselves.

Exception for list rows: a row's own Remove asks before it acts, so it is not isolated. It sits as a small danger-quiet button beside a small quiet Edit, 8px apart (`--space-2`), at the row's right edge, and its confirmation is the remove confirm strip below.

### Remove Confirm Strip
The remove question opens as a full-width strip directly under its row, not in place of the actions (the row never reflows). Danger-tint fill, a solid danger-line rule on top, 12px by 24px padding (16px sides at 64rem and below). The question ("Remove "Deploy API" from the template?") reads in ink body-small at 400 on the left; on the right a small filled danger Remove and a small quiet Keep, 8px apart. Focus lands on Keep, the safe answer, and Escape answers Keep. While removing, the button reads "Removing".

### Markdown Body
Runbook instructions render from Markdown in Poppins (never the serif) at the size of their context: 0.875rem in step rows and the preview. Blocks carry no browser margins; 12px separates consecutive blocks, so nothing pads the first or last line. Lists indent 24px with 4px between items. Links are violet-strong and underlined, opening in a new tab; only http, https and mailto links survive, anything else renders as plain text. Code follows the Code role: inline on deep stone with 6px radius and 0.1em by 4px padding; blocks on deep stone with a hairline border, 6px radius, 12px by 16px padding and horizontal scroll. No images and no raw HTML: both are dropped.

### Sortable Step Row
Each step is a line in the template's script: a drag handle, the step's sentence in title type (Poppins 500, 1rem, 1.35), its instructions beneath in the Markdown body, and Edit / Remove at the right edge. Steps are separated by dashed hairlines and carry no number; order within a phase is the order of the list. Instructions that run past about six lines fold to that height behind a fade and a "Show instructions" text button; the hidden tail is inert until opened. A step with notes says "Has notes" in caption muted. Editing opens the form inline beneath the row on stone, like an expanded table row.

### Drag Handle
A 36px square button with no fill or border at rest, holding an authored 20px SVG (a vertical stem with a chevron at each end, 1.6 stroke, round caps) in the ink stroke. Hover draws a hairline border; the cursor is grab, grabbing while carried. When held, the mark goes faint at 60% opacity. The carried row lifts with the panel lift and a 1px violet outline; no new shadow appears. Keyboard dragging is supported, across phases as well as within one.

### Phase Sections
Each phase is a section: its name in Poppins 600 at 1.2rem (1.3 line height) as the heading, then one white panel holding that phase's steps. An empty phase says "No pre-deployment steps yet." in muted body-small. The panel's foot holds a small quiet "Add … step" button under a dashed rule.

### Held Caption
While unsaved edits are open, every phase panel starts with the same caption ("Save or cancel your changes first."), so the reason sits wherever the user is looking. It is a caption-muted hint with row padding (12px by 24px) ruled off from the steps by a dashed hairline. Held controls point at their own panel's copy.

### Deactivated Rows
Deactivated items keep their place in the list. Their cells go faint and grayscale; the action cell stays at full strength so they remain editable; the Status column says "Deactivated" in words.

### Runbook Step States (not yet built: Plan 3 extension)
Intended for release and runbook screens; record of intent, not of shipped code. Status labels stay product words: Not started, In progress, Done, Skipped, Failed. The visual states borrow the script: **standby** (next up: brand-yellow outline), **go** (in progress: indigo fill with yellow text), **done** (time stamped in the right margin). Revisit this section when the screens ship.

## Do's and Don'ts

### Do:
- **Do** keep at most one violet-filled button per page or panel; everything else is quiet.
- **Do** put destructive actions in a separate danger group, outline-only (danger-quiet) until hover or focus. The exception is a list row's own Remove: a quiet danger Remove beside Edit with `--space-2`, confirmed in the full-width strip under the row.
- **Do** leave deactivated items in place, desaturated, with their status written as text.
- **Do** right-align times and other figures that must line up, since Poppins numerals are proportional.
- **Do** separate entries with dashed hairlines and reserve solid hairlines for structural edges.
- **Do** keep state transitions to 160ms ease-out, and drop all motion under prefers-reduced-motion.

### Don't:
- **Don't** use brand yellow for anything but current / next up: not warnings, not highlights, not decoration.
- **Don't** set Noto Serif anywhere except page titles.
- **Don't** show position or sequence numbers (margin cue numbers, event ids, row positions) as a visual element. Order is conveyed by order alone; the user finds these numbers unattractive.
- **Don't** use coloured status pills or dots per row; status is words.
- **Don't** hide or remove deactivated items from lists.
- **Don't** add shadows beyond the panel lift, or lift elements on hover.
- **Don't** add a logo or image mark; the wordmark is the text "Release Manager".
- **Don't** claim tabular figures; Poppins has none.
