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
  cue-number:
    fontFamily: "Noto Serif, Georgia, serif"
    fontSize: "1.728rem"
    fontWeight: 600
    lineHeight: 1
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
---

# Design System: Release Manager

## Overview

**Creative North Star: "The Calling Script"**

Every ordered thing is a numbered cue in a stage manager's prompt book. Sequence numbers stand in a serif margin column, the sentence of what happened (or what to do) reads beside them, and the time sits tight to the right margin. The item that is current or next up is unmistakable, because it is the only thing allowed to wear brand yellow. The system refuses the category default of a grey admin table with a coloured pill on every row.

The world is constrained by the user-pinned Litmos brand: deep indigo ink, electric violet, brand yellow and two warm stones, with Poppins as the working face. Inside that brand the prompt book supplies the structure: warm stone ground, white working panels with hairline borders, dashed rules between entries like ruled script paper, and a quiet serif voice (Noto Serif 600) that speaks only for page titles and cue numbers. Density is office-desk operational: desktop-first, comfortable at 1280px, still usable at 1024px.

The tone is calm and procedural, never decorated. Colour is spent on meaning: violet for what you can act on, yellow for where you are, red for what can hurt, and text for everything else. The wordmark is text only ("Release Manager"); there is no company logo.

Provenance: Calling Script was a grounded candidate chosen by the user over the assigned catalog roll (seed:42e467135dc13623), so this file carries no catalog `world:` key.

**Key Characteristics:**
- Margin cue column: violet Noto Serif sequence numbers as the primary hierarchy of ordered lists.
- Indigo top bar; stone ground; white panels with hairline borders and a near-invisible shadow.
- Violet for primary actions, selection, focus and caret. Yellow only for "current / next up".
- Dashed hairline rules between entries; solid hairlines only for structural edges.
- Destructive actions isolated in a separate danger group, outline-only at rest.
- Deactivated items stay in place, desaturated, with their status in words.
- Times right-aligned to the margin; numbers proportional (Poppins has no tabular figures).

## Colors

A warm-stone ground under deep indigo ink, with one electric accent for action and one bright accent for position.

### Primary
- **Litmos Violet** (violet): primary buttons, focus rings (2px, 2px offset), text selection, input caret, and the cue numbers in the margin column. One primary button per page at most.
- **Pressed Violet** (violet-strong): hover state of the primary button and of index links.

### Secondary
- **Brand Yellow** (yellow): the 2px underline on the current nav item. In Plan 3, the standby outline of the next-up runbook step.
- **Cue Light** (yellow-tint): the 1.2s background fade on audit events that arrive on refresh.

### Neutral
- **Prompt-Book Indigo** (ink): body text, headings, the top bar background, the select chevron and date-picker icon.
- **Muted Indigo** (muted): secondary text such as ledes, hints, table headers, event meta lines (8:1 on stone).
- **Faint Indigo** (faint): tertiary text such as the date under a time, deactivated rows, and resting input borders (5.6:1 on white).
- **Warm Stone** (stone): page ground, and the background of expanded edit rows inside a table.
- **Deep Stone** (stone-deep): skeleton bars and scrollbar thumb.
- **Paper White** (panel): working panels and inputs.
- **Hairline** (hairline): panel borders, quiet-button borders, dashed rules between entries.
- **On-Ink** (on-ink) and **On-Ink Muted** (on-ink-muted): primary and secondary text on the indigo bar.

### State
- **Danger** (danger, danger-strong, danger-tint, danger-line): destructive buttons, field errors, form alerts.
- **Warning Umber** (warning): the "Locked until" status text. It is a dark umber, never the brand yellow.
- **Success Green** (success): the transient confirmation notice above a list.

### Named Rules
**The Stage-Light Rule.** Yellow means "current / next up" and nothing else: the current nav item, the arrival cue on new events, and (Plan 3) the standby step. Warnings, highlights and decoration never borrow it.

**The One Voice Rule.** Violet marks what you can act on or what has focus. A page carries at most one filled violet button; every other action is a quiet outline.

## Typography

**Display Font:** Noto Serif 600 (with Georgia, serif)
**Body Font:** Poppins 400 / 500 / 600 (with system-ui, sans-serif)

**Character:** Poppins does all the work; Noto Serif is the stage manager's hand, appearing only where the script names a page or numbers a cue. All faces are self-hosted (the CSP is default-src 'self'). The scale is a 1.2 ratio from 1rem.

### Hierarchy
- **Headline** (Noto Serif 600, 2.074rem, 1.2): page titles only, balanced wrap.
- **Cue Number** (Noto Serif 600, 1.728rem, 1, violet): sequence numbers in the margin column.
- **Wordmark** (Poppins 600, 1.2rem): "Release Manager" in the top bar.
- **Title** (Poppins 500, 1rem, 1.35): the sentence of a cue entry, names in tables, index links.
- **Body** (Poppins 400, 1rem, 1.5): default text.
- **Body Small** (Poppins 400, 0.875rem): ledes (max 65ch), table cells, nav links, meta lines.
- **Label** (Poppins 500, 0.875rem): field labels and button text.
- **Clock** (Poppins 600, 0.9375rem): event times, right-aligned, never wrapping.
- **Caption** (Poppins 400, 0.75rem, 1.4): hints, field errors (500), the date under a time; table column headers use it at 600 in muted.

### Named Rules
**The Two Voices Rule.** Noto Serif appears in exactly two places: page titles and margin cue numbers. Everything else, including empty states and dialog titles, is Poppins.

**The Proportional Numerals Rule.** Poppins ships no tabular figures (verified), so numerals are proportional. Alignment comes from layout instead: times and other figures that must line up are right-aligned. Do not promise "tabular everywhere".

## Layout

A single column under a 64px indigo top bar: wordmark left, text nav after it, signed-in user and role with a Sign out button pushed right. The page container is max 72rem, centred, padded 40px top, 32px sides, 48px bottom; at 64rem and below the bar and page side padding drop to 20px.

A page opens with a page head: serif title and one-line lede on the left, the page's single primary action on the right (wrapping beneath on narrow widths). Filters sit in a wrapping row of fields beneath it. The working content is one white panel.

The cue row is a grid: a 92px margin column (72px at 64rem and below) holding the number, the sentence and its meta line in the middle, and a 168px time column right-aligned. Rows are separated by dashed hairlines and padded 16px vertically.

Spacing runs on a 4px base (4, 8, 12, 16, 20, 24, 32, 40, 48). Forms stack fields 20px apart; inline edit forms tighten to 16px and lay fields in an auto-fit grid of min 14rem columns.

## Elevation & Depth

Flat, layered by tone. Depth comes from white panels on stone ground with a 1px hairline border; the only shadow is a barely-there lift under panels. Nothing elevates on hover. Expanded edit rows recess into stone rather than rise.

### Shadow Vocabulary
- **Panel lift** (`box-shadow: 0 1px 2px rgb(41 30 81 / 0.08)`): every white panel, nothing else.

### Named Rules
**The Paper Rule.** Surfaces are sheets of paper on a desk, not cards in the air. No shadow beyond the panel lift, no hover elevation.

## Shapes

Gently rounded and consistent: panels at 10px, every control (buttons, inputs, selects, alerts, skeleton bars) at 6px. Borders are 1px. Dashed hairlines divide entries within a list (ruled script paper); solid hairlines mark structural edges such as table headers and the top of the danger group. The current nav item is marked by a 2px bottom border, not a shape.

## Components

### Buttons
Calm and rectangular; one filled button per context.
- **Shape:** gently rounded (6px), 44px tall, 20px side padding, Poppins 500 at 0.875rem.
- **Primary:** violet fill, white text; hover deepens to violet-strong. 160ms ease-out transitions on colour and border.
- **Quiet:** transparent with a hairline border and ink text; hover turns the border ink. Used for Cancel, Edit, Load more, Clear filters.
- **Small:** 36px tall, 16px padding, for row and danger-group actions.
- **On-bar:** transparent with a 35% white border on the indigo bar (Sign out); hover brightens the border to white.
- **Danger quiet:** muted text on a hairline outline at rest, so it never pulls the eye; on hover or focus it turns red, gains the danger tint and a red border.
- **Danger:** red fill, white text, deepening on hover. Only for the confirming step of a destructive action (Reset password submit).
- **Busy:** buttons stay focusable with aria-disabled and drop to 60% opacity with a progress cursor; the label changes ("Saving").

### Inputs / Fields
- **Style:** white fill, 1px faint border, 6px radius, 44px tall, 12px padding. Label above in Poppins 500 0.875rem; hint below in caption muted.
- **Hover / Focus:** border goes ink on hover; on focus the border turns violet and the violet focus ring sits flush (offset 0).
- **Error:** red border, red caption error message (500) under the field; a form-level alert is a danger-tint box with a danger-line border.
- **Selects:** same vocabulary, native appearance removed, ink chevron drawn at the right. Date inputs draw their calendar icon in ink.

### Navigation
- **Style:** text links at 0.875rem in on-ink-muted, spaced 24px, stretching the full bar height.
- **Hover:** text brightens to white.
- **Current:** white, weight 600, with a 2px brand-yellow underline at the bar's bottom edge.

### Panels and Tables
- **Panel:** white, 1px hairline border, 10px radius, panel lift.
- **Data table:** 0.875rem cells, 12px by 16px padding; column headers at caption 600 in muted over a solid hairline; dashed hairlines between rows; the actions column (header and cells) is right-aligned. An expanded edit row sits on stone with 20px by 24px padding.
- **Status:** written words, weight 500 (Active, Deactivated, Locked until…), with a muted caption note under it (Temporary password). No pills, no dots.

### The Margin Cue Column (signature)
Each entry of an ordered list is a cue. Its number stands in a left margin column in violet Noto Serif; the entry reads as a sentence in Poppins 500 ("Priya Shah signed in"), with the event code, actor and subject beneath in muted body-small separated by decorative middots; field changes list as "field: from → to". The time is right-aligned in clock type with the day beneath it in faint caption. New entries that arrive on refresh fade from cue-light yellow to transparent over 1.2s; under reduced motion they simply appear.

### Danger Group
Account-level actions that act at once (Deactivate, Reset password) live in their own group inside the edit panel: 32px below Save / Cancel, above a solid hairline, as small danger-quiet buttons. Reversals (Reactivate) are ordinary quiet buttons. A user cannot reach these actions for themselves.

### Deactivated Rows
Deactivated items keep their place in the list. Their cells go faint and grayscale; the action cell stays at full strength so they remain editable; the Status column says "Deactivated" in words.

### Runbook Step States (not yet built: Plan 3 extension)
Intended for release and runbook screens; record of intent, not of shipped code. Status labels stay product words: Not started, In progress, Done, Skipped, Failed. The visual states borrow the script: **standby** (next up: brand-yellow outline), **go** (in progress: indigo fill with yellow text), **done** (time stamped in the right margin). Steps are numbered in the margin cue column. Revisit this section when the screens ship.

## Do's and Don'ts

### Do:
- **Do** number ordered lists in the margin cue column: violet Noto Serif 600, right of a 24px inset, times right-aligned in the far column.
- **Do** keep at most one violet-filled button per page or panel; everything else is quiet.
- **Do** put destructive actions in a separate danger group, outline-only (danger-quiet) until hover or focus.
- **Do** leave deactivated items in place, desaturated, with their status written as text.
- **Do** right-align times and other figures that must line up, since Poppins numerals are proportional.
- **Do** separate entries with dashed hairlines and reserve solid hairlines for structural edges.
- **Do** keep state transitions to 160ms ease-out, and drop all motion under prefers-reduced-motion.

### Don't:
- **Don't** use brand yellow for anything but current / next up: not warnings, not highlights, not decoration.
- **Don't** set Noto Serif anywhere except page titles and margin cue numbers.
- **Don't** use coloured status pills or dots per row; status is words.
- **Don't** hide or remove deactivated items from lists.
- **Don't** add shadows beyond the panel lift, or lift elements on hover.
- **Don't** add a logo or image mark; the wordmark is the text "Release Manager".
- **Don't** claim tabular figures; Poppins has none.
