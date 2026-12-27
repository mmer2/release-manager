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
  success-tint: "#e6f4ea"
typography:
  headline:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  wordmark:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  title:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.35
  body:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
  clock:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
  caption:
    fontFamily: "Poppins, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: "ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "10px"
  pill: "999px"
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
    height: "52px"
    padding: "0 32px"
  button-primary:
    backgroundColor: "{colors.violet}"
    textColor: "{colors.on-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "38px"
  button-primary-hover:
    backgroundColor: "{colors.violet-strong}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "38px"
  button-small:
    padding: "0 16px"
    height: "32px"
  button-onbar:
    backgroundColor: "transparent"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "32px"
  button-danger-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "32px"
  button-danger-quiet-hover:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "38px"
  button-danger-hover:
    backgroundColor: "{colors.danger-strong}"
  button-step-done:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.violet-strong}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "32px"
  button-step-done-hover:
    backgroundColor: "{colors.violet}"
    textColor: "{colors.on-ink}"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    size: "32px"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "38px"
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
    size: "32px"
  step-row:
    backgroundColor: "{colors.panel}"
    padding: "16px 24px 10px"
  confirm-strip:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    padding: "12px 24px"
  step-alert:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    typography: "{typography.body-sm}"
    padding: "12px 24px"
  step-alert-changed:
    backgroundColor: "{colors.stone}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    padding: "12px 24px"
  step-status:
    textColor: "{colors.muted}"
    typography: "{typography.body-sm}"
  step-pill:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 8px"
    height: "24px"
    width: "96px"
  step-pill-in-progress:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.ink}"
  step-pill-done:
    backgroundColor: "{colors.success-tint}"
    textColor: "{colors.success}"
  step-pill-skipped:
    backgroundColor: "{colors.stone-deep}"
    textColor: "{colors.muted}"
  step-pill-failed:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
  progress-token:
    textColor: "{colors.muted}"
    typography: "{typography.label}"
  nav-menu:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    padding: "8px"
  page-tab:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    padding: "8px 0 12px"
  page-tab-selected:
    textColor: "{colors.ink}"
  entry-row:
    backgroundColor: "{colors.panel}"
    padding: "10px 24px"
  reason-note:
    backgroundColor: "{colors.stone-deep}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    padding: "12px 16px"
---

# Design System: Release Manager

## Overview

**Creative North Star: "The Calling Script"**

Every entry is a line in a stage manager's prompt book. The sentence of what happened (or what to do) heads the entry, its detail reads beneath it, and the time sits tight to the right margin. Order is carried by the order of the lines alone; nothing is numbered. The item that is current or next up is unmistakable, because it is the only thing allowed to wear brand yellow. The system refuses the category default of a grey admin table with a coloured pill on every row; the one pill it keeps is the runbook step's status, where release night reads a destination's progress down one column.

The world is constrained by the user-pinned Litmos brand: deep indigo ink, electric violet, brand yellow and two warm stones, with Poppins as the working face. Inside that brand the prompt book supplies the structure: warm stone ground, white working panels with hairline borders, dashed rules between entries like ruled script paper, and one face throughout: page titles are Poppins at 500, a size step up rather than a second voice. Density is office-desk operational: desktop-first, comfortable at 1280px, still usable at 1024px.

The tone is calm and procedural, never decorated. Colour is spent on meaning: violet for what you can act on, yellow for where you are, red for what can hurt, and text for everything else. The wordmark is text only ("Release Manager"); there is no company logo.

Provenance: Calling Script was a grounded candidate chosen by the user over the assigned catalog roll (seed:42e467135dc13623), so this file carries no catalog `world:` key.

**Key Characteristics:**
- Sentence-led entries: the sentence in Poppins 500 heads each entry, meta beneath, time right-aligned; no position or sequence numbers.
- Indigo top bar; stone ground; white panels with hairline borders and a near-invisible shadow.
- Violet for primary actions, selection, focus and caret. Yellow only for "current / next up".
- Dashed hairline rules between entries; solid hairlines only for structural edges.
- Destructive actions outline-only at rest: account actions isolated in a separate danger group; in list rows a quiet Remove beside Edit, confirmed in a full-width strip under the row.
- Deactivated items stay in place, desaturated, with their status word in its quiet pill.
- Times right-aligned to the margin; numbers proportional (Poppins has no tabular figures).

## Colors

A warm-stone ground under deep indigo ink, with one electric accent for action and one bright accent for position.

### Primary
- **Litmos Violet** (violet): primary buttons, focus rings (2px, 2px offset; flush inside the Admin menu panel), text selection, input caret, the underline of the selected Write / Preview tab and of the selected page tab, and the outline of a step row while it is carried. How many filled violet buttons a page may carry is the One Voice Rule.
- **Pressed Violet** (violet-strong): hover state of the primary button and of index links; links inside Markdown instructions and text buttons such as "Show instructions".

### Secondary
- **Brand Yellow** (yellow): the 2px underline on the current nav item, on the Admin trigger while any page inside it is current, under the current item in the Admin menu, and as the fill of every "In progress" Status Pill (a runbook step, a release, a destination).
- **Cue Light** (yellow-tint): the 1.2s background fade on audit events that arrive on refresh.

### Neutral
- **Prompt-Book Indigo** (ink): body text, headings, the top bar background, the select chevron and date-picker icon.
- **Muted Indigo** (muted): secondary text such as ledes, hints, table headers, event meta lines (8:1 on stone).
- **Faint Indigo** (faint): tertiary text such as the date under a time, deactivated rows, and resting input borders (5.6:1 on white).
- **Warm Stone** (stone): page ground, the background of expanded edit rows inside a table and of the inline add / edit form in a release's PRs panel, and the hover fill of Admin menu items.
- **Deep Stone** (stone-deep): skeleton bars, scrollbar thumb, the fill behind inline code and code blocks, and the cancelled-reason note on a release.
- **Paper White** (panel): working panels and inputs.
- **Hairline** (hairline): panel borders, quiet-button borders, dashed rules between entries.
- **On-Ink** (on-ink) and **On-Ink Muted** (on-ink-muted): primary and secondary text on the indigo bar.

### State
- **Danger** (danger, danger-strong, danger-tint, danger-line): destructive buttons, field errors, form alerts, the remove confirm strip under a list row, the Failed status pill on a runbook step, the "A step failed" Status Pill on a release's destination row, the attention mark on a destination's progress, and a refused status change's strip under its row.
- **Warning Umber** (warning, warning-tint): the "Locked until …" Status Pill (warning on warning-tint), and "Goes to no destinations" (at 500) on a component entry or a create form's pending row, since a component that deploys nowhere is worth noticing. It is a dark umber, never the brand yellow.
- **Success Green** (success, success-tint): the transient confirmation notice above a list, the check on a destination whose runbook is all done, and the success Status Pill (success on success-tint): Done on a runbook step or destination, Completed on a release, Active in the admin tables.

### Named Rules
**The Stage-Light Rule.** Yellow means "current / next up" and nothing else: the current nav item, the Admin trigger when one of its pages is current, the current item in the Admin menu, the arrival cue on new events, and whatever is in progress: the In progress Status Pill, filled yellow, on a runbook step, a release or a destination. Warnings, highlights and decoration never borrow it.

**The One Voice Rule.** Violet marks what you can act on or what has focus. At most one filled violet button sits in the page head, plus one per open panel (its submit); every other action is a quiet outline.

## Typography

**Display Font:** Poppins 500 (with system-ui, sans-serif), the body face
**Body Font:** Poppins 400 / 500 / 600 (with system-ui, sans-serif)
**Label/Mono Font:** the platform monospace stack (ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace), for code inside Markdown only

**Character:** Poppins does all the work, page titles included; they stand out by size and tight tracking, not by a second face. Poppins is self-hosted (the CSP is default-src 'self'); the code face is the platform's own monospace, so nothing extra loads. The scale is a working tool's: 14px body, steps about 1.125x apart, and nothing under 12px (the caption is the floor).

### Hierarchy
- **Headline** (Poppins 500, 1.75rem, 1.2, -0.02em tracking): page titles only, balanced wrap.
- **Wordmark** (Poppins 600, 1rem): "Release Manager" in the top bar.
- **Title** (Poppins 500, 0.875rem, 1.35): the sentence that heads an audit entry, names in tables, index links, entry names on the release page.
- **Body** (Poppins 400, 0.875rem, 1.5): default text, table cells and input values.
- **Body Small** (Poppins 400, 0.8125rem): ledes (max 65ch), nav links, meta lines. Meta and status lines (the runbook status line, ledes, the audit entry's meta fields) sit here at 13px, a step above the 12px caption hints, so the two stay distinguishable.
- **Label** (Poppins 500, 0.8125rem): field labels, button text, and page tabs (Overview / Runbook / History).
- **Clock** (Poppins 600, 0.8125rem): event times, right-aligned, never wrapping.
- **Caption** (Poppins 400, 0.75rem, 1.4): hints, field errors (500), the date under a time, the meta or URL line under a release entry; table column headers use it at 500 in muted; the Write / Preview tabs use it at 500, with an invisible hit area that reaches 32px tall.
- **Code** (platform monospace 400): inline code at 0.75rem (the caption floor) on a deep-stone fill; code blocks at 0.8125rem. Only inside rendered Markdown.

### Named Rules
**The One Face Rule.** Poppins is the only face. Page titles are its largest size at 500 with -0.02em tracking; nothing else takes that size. (Page titles were Noto Serif until 2026-12-10; the serif read as a mismatch beside Poppins.)

**The Proportional Numerals Rule.** Poppins ships no tabular figures (verified), so numerals are proportional. Alignment comes from layout instead: times and other figures that must line up are right-aligned. Do not promise "tabular everywhere".

## Layout

A single column under a 52px indigo top bar: wordmark left, then a three-item nav (Home, Releases, and the Admin menu, which holds the administration pages), signed-in user and role with a Sign out button pushed right. The user's name and role are themselves a menu, built and drawn like the Admin menu (a chevron, a sheet of links, yellow underline while one of its pages is open), its sheet hanging from the bar's right edge; it holds the user's own pages, today just "Change password". That page sits inside the app: the page title, a lede, the success notice line, then the form on a white panel 28rem wide and 24px padded: Current password, New password (with its length hint) and Confirm new password, then the primary "Change password". A mismatch says "The passwords don't match." under Confirm without contacting the server; after a change the fields clear and the notice reads "Password changed. You've been signed out everywhere else." The same form, Sign out beside its submit, is the forced change after a temporary password, on the bare sign-in sheet. Under the sign-in form sits a quiet "Forgot your password?" link (body-small, muted, underlined in faint, violet-strong on hover), the same link style as every "Back to sign in". Forgot password uses the same sheet: "Reset your password", the lede "Enter the email on your account and we'll send you a link.", an Email field, primary "Send reset link", then "Back to sign in". On submit the form is replaced, focus moving to it, by the same confirmation whatever the server knows ("If an account uses that email, we've sent a link. It expires in 30 minutes.") in ink, the hint "No email on your account? Ask an Administrator to reset your password." in body-small muted, and "Back to sign in". The reset link's page checks the link first (a Loading status), then shows "Set a new password": New password with its length hint and Confirm new password, primary "Set password"; success returns to sign in with the notice "Password changed. Sign in with your new password." A dead link shows "Link expired" with the lede "This reset link has expired or already been used." and a "Send a new link" link instead of the form. The page container is max 72rem, centred, padded 40px top, 32px sides, 48px bottom; at 64rem and below the bar and page side padding drop to 20px, the nav gap tightens to 16px, and the role stacks under the user's name in caption size, right-aligned, so the bar keeps one row at 1024px.

A page opens with a page head: the page title and one-line lede on the left, the page head's one primary action on the right (wrapping beneath on narrow widths). Filters sit in a wrapping row of fields beneath it. The working content is one white panel.

The release page splits its Overview into two columns 32px apart: a main column (Summary, then Components) and a `minmax(18rem, 26rem)` aside holding Destinations above PRs, 32px apart. At 64rem and below it collapses to one column, aside last. The release danger group spans both columns at the page foot. Inline forms in the release's panels cap at 48rem, the cancel reason panel at 40rem.

The audit entry row is a grid with no number column: the sentence spans the width as the row header, the meta fields (event code, actor, subject) sit on the line beneath, any field changes beneath those, and a 168px time column (144px at 64rem and below) stands right-aligned beside all of them. Rows are padded 10px by 24px (16px sides at 64rem and below) and separated by dashed hairlines.

The runbook template stacks its phases in run order, 32px apart, each a heading over one panel. The step row is a three-column grid with no number column: a 32px handle, the sentence and its instructions (instructions capped at 72ch), and the actions at the right edge, 16px apart, padded 16px top, 10px bottom, 24px sides (16px sides at 64rem and below).

Spacing runs on a 4px base (4, 8, 12, 16, 20, 24, 32, 40, 48). Forms stack fields 20px apart; inline edit forms tighten to 16px and lay fields in an auto-fit grid of min 14rem columns. A form whose fields would otherwise leave one orphaned on a second row caps the grid at three columns instead, so it reads as deliberate rows: Create user puts Username, Display name and Email (who they are) on the first row and Role and Temporary password (what they can do, how they sign in) on the second, and still wraps to two columns, then one, as the panel narrows.

## Elevation & Depth

Flat, layered by tone. Depth comes from white panels on stone ground with a 1px hairline border; the only shadow is a barely-there lift under panels. Nothing elevates on hover. Expanded edit rows recess into stone rather than rise. A step row being carried by drag borrows the panel lift and a 1px violet outline; it gets no shadow of its own.

### Shadow Vocabulary
- **Panel lift** (`box-shadow: 0 1px 2px rgb(41 30 81 / 0.08)`): every white panel, and a step row while it is carried; nothing else.

### Named Rules
**The Paper Rule.** Surfaces are sheets of paper on a desk, not cards in the air. No shadow beyond the panel lift, no hover elevation.

## Shapes

Gently rounded and consistent: panels at 10px, every control (buttons, inputs, text areas, selects, alerts, skeleton bars, code) at 6px. Borders are 1px. Dashed hairlines divide entries within a list (ruled script paper); solid hairlines mark structural edges such as table headers and the top of the danger group, and a solid danger-line rule opens the remove confirm strip. Page tabs sit on a solid structural hairline. The runbook step's status pill is the one fully rounded shape (999px), so it never reads as a button. The current nav item is marked by a 2px bottom border, not a shape; the current Admin menu item by a 2px yellow text underline.

## Components

### Buttons
Calm and rectangular; filled violet only as the One Voice Rule allows.
- **Shape:** gently rounded (6px), 38px tall, 16px side padding, Poppins 500 at 0.8125rem.
- **Primary:** violet fill, white text; hover deepens to violet-strong. 160ms ease-out transitions on colour and border.
- **Quiet:** transparent with a hairline border and ink text; hover turns the border ink. Used for Cancel, Edit, Load more, Clear filters.
- **Small:** 32px tall (the hit-target floor), 16px padding, for row and danger-group actions.
- **On-bar:** transparent with a 35% white border on the indigo bar (Sign out); hover brightens the border to white.
- **Danger quiet:** muted text on a hairline outline at rest, so it never pulls the eye; on hover or focus it turns red, gains the danger tint and a red border.
- **Danger:** red fill, white text, deepening on hover. Only for the confirming step of a destructive action (Reset password submit, Remove in the remove confirm strip, and the Cancel release submit).
- **Text:** no box; Poppins 500 at 0.8125rem in violet-strong, underline appearing on hover. For in-row disclosure ("Show instructions" / "Hide instructions").
- **Row primary (step Done):** small, white with a 1px violet border and violet-strong text, min 4.5rem wide; hover fills violet with white text. The One Voice Rule counts filled buttons: a runbook has one Done per actionable row, and twenty filled violet buttons would shout, so the row's primary is violet in outline until the pointer is on it.
- **Icon:** a small quiet button squared to 32px around an authored 20px mark (the row's More: three 1.6px-radius dots). Its border goes ink while what it opened is showing. Named for assistive tech ("More actions for Flush CDN cache").
- **Busy:** buttons stay focusable with aria-disabled and drop to 60% opacity with a progress cursor; the label changes ("Saving", "Removing").
- **Held:** a control refused because unsaved edits are open keeps the 60% opacity but takes a `not-allowed` cursor; `progress` stays for a write in flight. The reason is given by the held caption it points at.

### Inputs / Fields
- **Style:** white fill, 1px faint border, 6px radius, 38px tall, 12px padding. Label above in Poppins 500 0.8125rem; hint below in caption muted.
- **Hover / Focus:** border goes ink on hover; on focus the border turns violet and the violet focus ring sits flush (offset 0).
- **Error:** red border, red caption error message (500) under the field; a form-level alert is a danger-tint box with a danger-line border.
- **Selects:** same vocabulary, native appearance removed, ink chevron drawn at the right. Date inputs draw their calendar icon in ink.
- **Text areas:** the input vocabulary grown to at least 5.5rem, 8px by 12px padding, body-small text, vertical resize only.
- **Write / Preview tabs:** every Markdown field (runbook step instructions, release summaries) carries two text tabs at the right of its label row, 16px apart, in caption at 500, muted; hover goes ink; the selected tab is ink with a 2px violet underline. Never yellow: selection is not "current / next up". The preview is a white box with a hairline border, 6px radius and 12px by 16px padding; with no source it reads "Nothing to preview." in faint.

### Navigation
- **Style:** three items on the bar (Home, Releases, Admin) as text at 0.8125rem in on-ink-muted, spaced 24px, stretching the full bar height.
- **Hover:** text brightens to white.
- **Current:** white, weight 600, with a 2px brand-yellow underline at the bar's bottom edge. The Admin trigger takes the same treatment whenever any page inside it is current.

### Admin Menu
A disclosure, not an ARIA menu: a button that shows a list of ordinary links.
- **Trigger:** the nav-link vocabulary (on-ink-muted, white on hover and while open) plus an authored 10 by 6px chevron (1.5 stroke, round caps) 8px after the label, which turns 180 degrees when open (160ms ease-out).
- **Panel:** white, 1px hairline border, 10px radius, the panel lift and no other shadow; 8px padding, min 13rem wide; pinned 4px under the trigger with its link text aligned to the trigger's label, and layered above page content.
- **Items:** ink Poppins at 0.8125rem, 8px by 12px padding, 6px radius; hover fills stone. The current item is weight 600 with a 2px yellow text underline. Focus uses the violet ring, flush, because the bar's white ring would vanish on white.
- **Contents:** each item is filtered by its own permission, in nav order; when nothing is left, Admin is not shown.
- **Behaviour:** Escape closes it and returns focus to the trigger; a pointer press outside, tabbing out, choosing an item, or any route change closes it.

### Settings List
System settings holds four sections, each a section title over a white panel (max 48rem) of ruled rows: label (body-small, weight 500, muted) in a 10rem column, value beside it, rows at least 48px tall and divided by the dashed hairline used between entry rows; under 40rem the label stacks above its value. Sections sit 32px apart. The page head has no action; one notice line under it reports the latest success. Everything is set here: nothing on the page comes from the server's environment.

**App URL.** One row, "Address": the URL in ink, or in muted "Not set. No emails are sent until it is.", with a small quiet Change ("Set address" when unset). Change opens the field in place (max 28rem, labelled "App URL" for assistive tech, hint "Links in emails start with this address, like https://releases.example.com.") with a small primary Save and quiet Cancel; Save and Cancel return focus to Change. It can be changed but not cleared.

**Email.** One form. "Send with" is three native radios (Off, Resend, AWS SES), each framed in a hairline box 32px tall; the chosen one takes the violet frame and weight 500. A body-small hint beneath says what the choice does. Off shows nothing more; Resend adds From and API key; AWS SES adds From, Access key ID, Secret access key and Region (a native select of the regions SES offers). A saved credential reads "Set" (the access key ID masked to "…" and its last four characters) with a small quiet Replace; Replace swaps in its field (secrets are password fields, never prefilled) and a quiet "Keep the saved one" that backs out. A credential that can't be read says so ("The API key can't be read. Enter it again.") over its empty field. Save (small primary, the panel's one filled button) and Cancel sit under the fields, aligned with the values, above a dashed hairline; they are absent while Off is both saved and chosen. Below a solid hairline, the Test row says "Sends a test email to <address>." with a small quiet "Send test email"; it is disabled, with the reason in a hint beneath, while there are unsaved changes, no app URL, no complete provider, or no email on the Administrator's account. A server error sits under its field and focus moves to the first one; other failures use the form alert. Successes: "App URL saved.", "Email settings saved. Send a test email to check them.", "Email turned off.", "Test email sent to <address>."

**Release emails.** One row, "Send to": the addresses in ink, one per line, or in muted "None. No release emails are sent.", with a small quiet Change ("Add addresses" when there are none). While email isn't set up, a muted line beneath says "Nothing is sent until email is set up." Change opens a six-line box in place (max 28rem, labelled "Addresses" for assistive tech, hint "One address per line. Everyone here is emailed when a release is created, ready, back in planning or cancelled. Leave it empty to send none.") with a small primary Save and quiet Cancel; both return focus to Change. A refused address is named under the box. Successes: "Release emails saved.", "Release emails turned off." A release's history says what became of each email ("Ready email sent to 6 addresses"), with any address that failed masked.

**What a release email looks like.** The app's look, held to what mail clients allow: tables, inline styles, no images. A white 600px sheet on Warm Stone under an indigo bar reading "Release Manager"; the release's Status Pill; the headline ("Release 2931 is ready"); then labelled facts (muted label, ink value at 600). The ready email adds Destinations and Components as hairline-ruled rows, name and code or team on the left, date or scope right-aligned: "No date yet" and "All destinations" are muted, "No destinations" is Warning Umber. One violet button, "Open the release". A muted line beneath the sheet says why the reader got it. Fonts fall back to Segoe UI or Arial where Poppins isn't installed.

**GitHub.** Last, a "GitHub" section title over a panel in the same ruled rows. The Token row says where the token stands in one ink line: "Set by Sam Okafor on 18 Dec · reads as sam-okafor", with small quiet Test and Replace and a small danger-quiet Remove beneath; or, in muted, "Not set up. PRs show no merge status until a token is added."; or "The GitHub token stopped working on 18 Dec. Enter a new one." / "The GitHub token can't be read. Enter it again.". Whenever there is no working token, and after Replace, a password field (max 28rem, its visible label is the row's "Token") with the hint "A fine-grained token with read-only access to Pull requests on the repos your releases use." and a small primary Save (the panel's one filled button; "Checking" while GitHub is asked); Replace adds a small quiet Cancel that returns focus to Replace. Remove asks through the Confirm Strip: "Remove the GitHub token? PRs stop showing merge status." The token is never shown back. The interval row reads "Re-check PRs every [2] minutes" with a 4.5rem right-aligned number field and a small quiet Save. Successes use the page's one notice line ("GitHub token saved.", "GitHub reads this token as sam-okafor.", "GitHub token removed.", "Re-check interval saved."); a server error sits under its field and focus moves there.

### Panels and Tables
- **Panel:** white, 1px hairline border, 10px radius, panel lift.
- **Data table:** body-size cells (0.875rem), 9px by 14px padding (9px by 12px at 64rem and below); column headers at caption 500 in muted over a solid hairline; dashed hairlines between rows; the actions column (header and cells) is right-aligned. An expanded edit row sits on stone with 20px by 24px padding. A value nobody has set reads "Not set" in faint. The Components table has a Deployment order column after Deployment method, right-aligned because Poppins figures are proportional, with a wider gap before Team; the rows themselves stay alphabetical.
- **Status:** a Status Pill (below): Active success, Archived and Deactivated quiet, "Locked until …" warning; a muted caption note can sit under the pill, outside it (Temporary password). No dots.
- **Status Pill:** one family for every status shown outside the runbook rows (releases list, release head, a release's destination rows, the admin tables): the word in label type (Poppins 500, 13px) centred in a fully rounded pill 24px tall, at least 96px wide and growing for longer words ("Locked until 18:30", "A step failed"), 12px side padding, never wrapping. Seven tones: current, ink on brand yellow (In progress only, the Stage-Light Rule); success, Success Green on success-tint (Completed, Done, Active); danger, on danger-tint (A step failed); warning, Warning Umber on warning-tint (Locked until …); neutral, muted on panel in a hairline outline (Planning, Not started); ready, ink on panel in an ink outline (Ready only: Planning's pill, firmed up, for a release prepared but not running); quiet, muted on stone-deep (Cancelled, Archived, Deactivated). The pill is the word: it is read as written, never aria-hidden. The runbook step pill (Step Status) is the same family at a fixed width.

### The Sentence-Led Entry (signature)
Each audit event is one entry, headed by its sentence in Poppins 500 ("Priya Shah signed in"), which is also the row header for assistive tech. The event code, actor and subject sit beneath it in muted body-small separated by decorative middots; field changes list beneath those as "field: from → to". The time is right-aligned in clock type with the day beneath it in faint caption. Entries are separated by dashed hairlines and carry no number. New entries that arrive on refresh fade from cue-light yellow to transparent over 1.2s; under reduced motion they simply appear.

**Release History variant.** A release's History tab uses the same entry with no event code and no subject field (the subject is the release), so "by …" opens the meta line with no leading separator (an event with no person reads "system", and a merge check reads "GitHub check": "core #1 merged"); field changes use reader words for their labels. It sits under a muted body-small lede with the time zone. The Audit log keeps its codes, because its action filter uses them.

### Danger Group
Account-level actions that act at once (Deactivate, Reset password) live in their own group inside the edit panel: 32px below Save / Cancel, above a solid hairline, as small danger-quiet buttons. Reversals (Reactivate) are ordinary quiet buttons. A user cannot reach these actions for themselves.

**Release danger group.** On a release, Cancel release sits in the same group at the page foot, across both columns, above a solid hairline, as a small danger-quiet opener; it is held while the Edit release draft has unsaved changes. It opens a reason panel whose submit is the filled danger Cancel release with a quiet "Keep release". Reopen release, the reversal, is a quiet button in the page head; its reason panel submits with a primary button beside a quiet "Not now". Escape in the reason field answers the safe way.

Exception for list rows: a row's own Remove asks before it acts, so it is not isolated. It sits as a small danger-quiet button beside a small quiet Edit, 8px apart (`--space-2`), at the row's right edge, and its confirmation is the remove confirm strip below.

### Remove Confirm Strip
One shared component for template steps, release PRs and release components. The remove question opens as a full-width strip directly under its row, not in place of the actions (the row never reflows). In a narrow column (the release's PRs aside) the buttons wrap beneath the question. Danger-tint fill, a solid danger-line rule on top, 12px by 24px padding (16px sides at 64rem and below). The question ("Remove "Deploy API" from the template?") reads in ink body-small at 400 on the left; on the right a small filled danger Remove and a small quiet Keep, 8px apart. Focus lands on Keep, the safe answer, and Escape answers Keep. While removing, the button reads "Removing".

### Markdown Body
Runbook instructions and release summaries render from Markdown in Poppins at the size of their context: 0.8125rem in step rows and the preview, body size in a release summary (capped at 72ch). Blocks carry no browser margins; 12px separates consecutive blocks, so nothing pads the first or last line. Lists indent 24px with 4px between items. Links are violet-strong and underlined, opening in a new tab; only http, https and mailto links survive, anything else renders as plain text. Code follows the Code role: inline on deep stone with 6px radius and 0.1em by 4px padding; blocks on deep stone with a hairline border, 6px radius, 12px by 16px padding and horizontal scroll. No images and no raw HTML: both are dropped.

### Sortable Step Row
Each step is a line in the template's script: a drag handle, the step's sentence in title type (Poppins 500, 0.875rem, 1.35), its instructions beneath under a caption-size "Instructions" label (500, muted) on a Warm Stone block (6px radius, 12px by 16px padding, 8px above), and Edit / Remove at the right edge. Steps are separated by dashed hairlines and carry no number; order within a phase is the order of the list. Instructions that run past about six lines fold to that height inside the block behind a fade and a "Show instructions" text button; the hidden tail is inert until opened. On a release runbook a Done or Skipped step reads as its record: the whole instructions block waits behind a "Show instructions" text button ("Hide instructions" once open, shown in full without the six-line fold), and folds again whenever a step becomes Done or Skipped; In progress, Failed and Not started steps show it open. The template has no notes: notes are what the person running a step writes down on the night, so neither the template's step form nor a release's add or edit step form asks for them. A release runbook shows the notes themselves (see Step Status). Editing opens the form inline beneath the row on stone, like an expanded table row. On a release runbook a muted caption line under the sentence says where the step came from only when that adds something: template steps, ad hoc steps and Deploy steps whose title still names their component ("Deploy Email Service") carry none; a renamed Deploy step says "Deploys Email Service"; rows the viewer may not reorder drop the handle column, and rows they may not change drop Edit / Remove. A Deploy step whose component deploys through an Azure DevOps pipeline carries that destination's run on the title line, after the title and any note mark, 12px from the title: "Open pipeline" in ink body-small with an authored 12px external mark (an arrow leaving a box, muted, drawn like the Destination Progress marks and aria-hidden), in the entry link style (faint underline at rest, violet-strong on hover). It opens in a new tab and is named in full for assistive tech ("Open pipeline for Deploy API, Europe (EU), in Azure DevOps (opens in a new tab)"; it starts with the visible text so voice control can find it); everyone who can see the release can follow it, read-only releases included. With no URL yet it reads "No pipeline link" in caption muted. Bamboo, template and ad hoc steps show neither. The release's edit step form for such a step adds an "Azure DevOps Pipeline URL" field (type url) after Instructions, with the caption hint "Link to this destination's run for this release."; each destination's copy of the step has its own URL, and clearing the field removes it.

### Drag Handle
A 32px square button with no fill or border at rest, holding an authored 20px SVG (a vertical stem with a chevron at each end, 1.6 stroke, round caps) in the ink stroke. Hover draws a hairline border; the cursor is grab, grabbing while carried. When held, the mark goes faint at 60% opacity. The carried row lifts with the panel lift and a 1px violet outline; no new shadow appears. Keyboard dragging is supported, across phases as well as within one on the template; on a release runbook each phase is its own drag context and steps never leave it.

### Phase Sections
Each phase is a section: its name in Poppins 600 at 1rem (1.3 line height) as the heading (the same title the release page's sections use), then one white panel holding that phase's steps. An empty phase says "No pre-deployment steps yet." in muted body-small. The panel's foot holds a small quiet "Add … step" button under a dashed rule.

### Held Caption
While unsaved edits are open, every phase panel starts with the same caption ("Save or cancel your changes first."), so the reason sits wherever the user is looking. It is a caption-muted hint with row padding (12px by 24px) ruled off from the steps by a dashed hairline. Held controls point at their own panel's copy. On a release each section in edit mode holds itself: while a form in it has unsaved changes its panel opens with the caption, and the section's other actions and its Done wait. While the Edit release draft has unsaved changes, the PRs panel shows the same caption and the Cancel release opener carries it beneath.

### Deactivated Rows
Deactivated items keep their place in the list. Their cells go faint and grayscale; the action cell stays at full strength so they remain editable; the Status column says "Deactivated" in its quiet pill. Cancelled releases follow the same rule on the Releases list: faint in place, "Cancelled" in its quiet pill, the version link still focusable with its violet ring intact.

### Page Tabs
A page-level ARIA tablist (Overview / Runbook / History on a release): text tabs 24px apart in Poppins 500 at 0.8125rem, muted, 8px top and 12px bottom padding; hover goes ink; the selected tab is ink with a 2px violet underline that sits on the solid structural hairline under the row. Arrow keys, Home and End move between tabs. Never yellow. A tab whose content is costly loads it the first time it is shown (History is lazy).

### Destination Switcher
The release page keeps its tab and the runbook's destination in the address (`?tab=runbook&destination=EU`; Overview, the default, leaves no tab), so a view can be linked and shared. Choosing a tab or a destination replaces the address rather than adding to history, so Back leaves the page; following a link into a runbook adds a step, so Back returns to where the link was. Unknown values fall back to Overview and the first destination. The release Runbook tab shows one destination at a time through a second-level ARIA tablist under the page tabs. Its tabs are the destination codes (AU, EU, US) in Poppins 600 at 0.8125rem with 0.04em tracking, 32px tall,, each followed by its progress (see Destination Progress) and named in full for assistive tech ("Europe (EU), 3 of 20 done"). They sit in a stone-deep tray (4px padding, 6px radius); the chosen destination is the sheet on top: white, hairline border, panel lift, ink text. Unchosen codes are muted, ink on hover. No underline and no violet, so it never reads as a second row of page tabs. Beneath it a body-small meta line names the destination in ink at 500, a decorative middot, and its planned date in muted. With no destinations the tab holds one panel: "No runbooks yet." at 500 over a muted body-small hint pointing to the Overview tab.

### Release Page
- **Head:** page title "Release …" with the release's Status Pill beside it, 12px to its right and centred on it (beneath it when they don't both fit). The page head's actions share that row. Beneath both, 20px down, a white panel the width of the page (12px by 24px padding, 16px sides at 64rem and below) holds the release's facts, side by side, 40px apart: Owner, then Branch when it has one, each a muted caption label over its value in body ink at 500. Long values wrap rather than widen the page. The page head's actions are a quiet Edit release in Planning (or Reopen release) and, 12px to its right, the release's next move for people who manage releases: a filled primary "Mark ready" in Planning, a quiet "Back to planning" in Ready and In progress, nothing after that. Both, and the confirm in their panels, are held while anything on the page is unsaved (the Edit release draft, a form in Components, Destinations, PRs or the runbook, or a step's typed Skip or Fail reason), because the move closes every form; the held caption sits right-aligned beneath. Each acts at once, unless it has something to say first (the two panels below), with no reason asked, says so in the notice line and puts focus on the page title. A refusal reads in a form alert under the head and stays after the refetch hides the button; a stale one offers Reload, any other Dismiss.
- **Mark ready's flags:** only when there is something to look at, Mark ready opens an inline panel under the head instead of acting: one plain line each for no components, no destinations and PRs GitHub reports as not merged (an unchecked PR is never counted, nor any PR without a GitHub token), then a filled "Mark ready" and a quiet "Not yet". It informs and never blocks, so its lines are body ink, not warnings. Focus lands on Not yet, the safe answer; Escape is Not yet. The panel shares its place with Edit release, one open at a time, and closes itself when nothing is left to flag.
- **Pausing a release in progress:** Back to planning opens the same kind of panel first, because it stops other people's work: "Steps can't be recorded until this release is marked ready again. Steps already recorded are kept.", then a filled "Back to planning" and a quiet "Not yet", which has focus. Marked ready again, a release with recorded steps goes straight back to In progress, and the notice says so.
- **Locked line:** the plan (details, PRs, destinations, components and runbook) can change only in Planning. In Ready and In progress its edit buttons are left out rather than greyed out, and one muted body-small line under the facts panel, for those who would otherwise have them, says why: "This release is ready. Move it back to planning to change it." ("in progress" once it has started; people who can't move it read "A Release Admin can move it back to planning to change it."). Notes, recording steps and Cancel release are not part of the plan and stay.
- **Edit release:** an inline panel under the head, offered in Planning only: "Release owner", then Summary, then Save and a quiet Cancel. It opens with focus in Summary, the field edited most (the owner select is disabled while its list loads). The owner select uses the create form's vocabulary: active Admins and Release Admins in name order, the signed-in user labelled "(you)", disabled with the current owner's name while the list loads, a form alert with Retry if it fails. An owner who is no longer eligible stays the selected value as "Gail Gone (no longer eligible)", with the caption hint "Gail Gone is no longer an active Admin or Release Admin."; any Save (even a summary-only one) is refused with "Choose an active Admin or Release Admin." under the select in place of the hint (never both lines at once), and focus lands on it, until an eligible owner is chosen. Only changed fields are sent; the owner goes only when it changed.
- **Cancelled-reason note:** "Cancelled: …" in ink body-small on deep stone, 6px radius, 12px by 16px padding, max 65ch. Quiet, not an alert: a settled state, not an error.
- **Completion:** nothing completes on its own. While a release is in progress and the server says it can complete (every destination done, none failed), a white panel reads "Every destination is done." at 500 on the left, with a filled primary "Mark complete" on the right for people who manage releases (others see the sentence alone); 16px by 24px padding, 20px below. It is the page's one filled violet button (Mark ready belongs to Planning, so the two never show together), and it is held while the Edit release draft has unsaved changes, with the held caption beneath. A refusal (stale, or not ready because a step failed meanwhile) reads in a form alert above it and stays after the refetch hides the button; a stale one offers Reload. Once completed, a settled line takes its place in the cancelled-note style, sized to its text: "Completed 22:14 by Sam Okafor." Placement: under the page head on Overview and History; on the Runbook tab it follows the destination's last phase (32px above it), so its arrival on the night never pushes the steps down under the pointer. It is one panel that moves, so a refusal stays with it across tabs. Reopen stays the Admin-only quiet button in the page head; its hint says the release goes back to In progress if any step has run, otherwise to Planning.
- **Section titles:** Summary, Components, Destinations and PRs share the phase title (Poppins 600, 1rem), each over one white panel.
- **Edit mode:** at rest a section shows its content only. Components, Destinations and PRs each carry one small quiet Edit at the right of the heading row (each runbook destination its own "Edit runbook"); pressed, it reads Done, the row actions and the panel foot appear, and the panel's edge darkens from hairline to faint: open for changes, without a new colour. Done waits, held, while a form in the section has unsaved changes. Edit is offered in Planning only, except on a runbook in progress: there it offers Add step, for a step that was forgotten, and Edit on Azure DevOps Deploy steps, whose form then holds the pipeline link alone. A change of status ends edit mode.
- **Entry rows:** a two-column grid (body, actions) padded 10px by 24px (16px sides at 64rem and below), min 3.5rem tall, separated by dashed hairlines, no numbers. The name in Poppins 500 at 1.35 leads; beneath it a meta line in caption muted. An entry that opens somewhere has its name as a link with an underline at rest in faint, turning violet-strong on hover (the entry link style). A PR row leads with the GitHub mark (16px, muted, aria-hidden), 10px before the text; the name is "{repo} #{number}" in the entry link style, opening the PR on GitHub in a new tab, and the meta line is the repository's owner ("example-org"). PRs list in the order they were added. With a GitHub token set, a PR row leads with its merge status as a Status Pill at least 7.5rem wide, exactly as a destination row does, so pills and names share one edge across both panels: Merged (success, led by Destination Progress's 12px check), Open (neutral), Closed (Warning Umber: closed without merging), Can't check (quiet, titled "GitHub couldn't find this PR, or the token can't see it."). A PR not yet checked keeps the slot empty; with no token there is no slot and the mark leads. In edit mode Edit and Remove drop beneath the row whenever the body would fall under 18rem, as on Destinations. When the token has stopped working, the panel opens with the caption "Merge status isn't updating: the GitHub token needs replacing." and the last-known pills stay. Archived entries stay in place, name and meta faint, the name ending "(archived)". Row actions are small quiet Edit and small danger-quiet Remove, 8px apart. A component's meta line starts with its owning team from the catalogue ("Payments · Added by X · date"), left out when the component has no team, and ends with where it goes: "All destinations", the codes it is limited to in the release's destination order ("AU, EU"), or "Goes to no destinations" in Warning Umber. A destination row leads with its status as a Status Pill at least 7.5rem wide (Not started neutral, In progress current, Done success, "A step failed" danger), so every pill shares one edge; beside it the name, a link in the entry link style that opens that destination's runbook (Runbook tab, that destination chosen; focus lands on the Runbook tab) with "(archived)" kept outside the link, and "Planned for Dec 4" or "No planned date" beneath in caption muted; then, only while the destination is unfinished, its count and mark from Destination Progress without the code ("3/20" with the warning triangle), right of the text. Done says it already, so a finished destination shows no count or check. In edit mode Set date and Remove drop beneath the row whenever the body would fall under 18rem, as it does in the release's side column. Planned dates follow the row date style (locale month and day, the year only when it is not the current one); its actions are Set date and Remove. An empty panel says "No PRs yet." / "No components yet." / "No destinations yet." in muted body-small.
- **Component picker:** at the Components panel foot, under a dashed rule: a select (max 24rem) with its label above and an Add button beside it, lined up with the control rather than the label. Add is that panel's one filled violet submit. While the picker holds input (a choice, or narrowed ticks) a quiet Cancel follows Add; it lets go of both and returns focus to the select. Beneath, a "Choose destinations" text disclosure opens the destination checklist; closed, the component goes to every destination.
- **Destination checklist:** a fieldset whose legend reads as a field label, then the destinations as house checkboxes ("Europe (EU)") wrapping in a row, 8px by 20px apart: 18px boxes, 4px radius, white with a faint border, ink on hover, violet fill with a white tick when checked, red border when in error. A caption hint beneath says what ticking means: "Ticking every destination includes ones added later." for a component, "Adds a separate copy to each destination." for an ad hoc runbook step. Every box starts ticked. Changing an entry's destinations opens the same checklist inline on stone under its row.
- **Create release form:** takes the place of the releases list, search included, under the page title "New release" with no lede; three stacked white panels on the stone (Details, Destinations, Components), 16px apart, capped at 48rem, with Create release and a quiet Cancel below them on the stone itself; Create release is the form's one filled submit. The page head has no action, so the submit is the page's only filled button. Cancel brings the list back as it was, any search kept, and focus returns to the head's Create release; Releases in the nav brings the list back too. Each panel is a named group with its title inside its own edge (Poppins 600, 1rem, an h2) and an optional caption hint beneath, padded 20px by 24px (24px foot), content 16px below the title. **Details** holds Version and Branch side by side, "Release owner" beneath Version, then Summary across. Branch is optional; its hint says that leaving it empty uses the version. The owner select lists active Admins and Release Admins in name order, the signed-in user preselected and labelled "Priya Shah (you)"; while the list loads it is disabled reading "Loading people"; if it fails, a form alert with Retry stands in its place under the "Release owner" label. With no one preselected it reads "Choose an owner" and a submit says "Choose an active Admin or Release Admin." under it. **Destinations** ("Each gets its own runbook. Add a planned date if you know it.") lists every active destination as a ruled row (dashed hairlines between, no numbers), each at least 3rem tall so ticking never shifts the rows below: a house checkbox ("Europe (EU)") in a 16rem column, then, only while ticked, a muted "Planned" label and an 11rem date input lined up down the panel. Unticking hides the date but keeps what was typed; ticking again restores it; only ticked destinations are sent. A row's error sits under its own name (past the box) or under its date; a half-typed date says "Enter a full date." **Components** ("Optional. Each goes to every destination unless you choose otherwise.") shows the chosen components as entry rows set directly on the panel, ruled by dashed hairlines like the destinations above, with no side padding so names sit on the panel's 24px inset, and the destination line as meta and small quiet "Destinations…" and danger-quiet Remove actions; a row's checklist opens on stone beneath it, the stone running to the panel's edges like the other inline panels. The picker below uses a quiet Add. A failed submit moves focus to the first thing to fix in panel order: Details, then Destinations, then Components.
- **PRs form:** adding or editing a PR opens a form inline on stone under a dashed rule: one "Pull request link" field (placeholder "https://github.com/", hint "Paste the PR from GitHub, like github.com/litmoscorp/Litmos_Core/pull/11057."), a small primary submit ("Add PR" or "Save") and a small quiet cancel; the foot otherwise holds a small quiet "Add PR". Any github.com link to the PR is accepted (its /files or /commits page too) and stored as the PR itself; anything else says "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>." under the field. After an add, focus returns to Add PR, so the next PR can be added from the keyboard.

- **History sentences for the owner and planned dates:** "Release 2523 created with Ana Ruiz as owner" for a release created with an owner (older events keep "Release 2523 created"); "Release 2523 owner changed to Ana Ruiz" for an edit that changed the owner, with any other fields saved alongside it as change lines; "Australia added to release 2523, planned for Dec 9" for a destination added with a planned date, in the row date style (an undated add keeps "Australia added to release 2523").

### Home
The page title ("Welcome, {name}") with Create release as its one filled violet button, for people who can create one. Beneath it, sections 32px apart, each a Poppins 500 title at 1.125rem over a white panel. A section with nothing to say is left out.
- **Counts:** one line on one panel, never tiles: open, in planning, ready, in progress, completed in the last 90 days. The figure is Poppins 600 in ink, its words muted with a faint underline, and each leads to the Releases list filtered to exactly what it counted. Zeros stay.
- **In progress:** a row per running release: its link, which opens the runbook, and yellow pill. How each destination is going is on the calendar and the release.
- **Release calendar:** a table of three weeks, Monday first, starting with this one. Outline chevron buttons beside the title ("Previous week", "Next week") move it a week at a time, with the days shown between them in ink at 500 and years only when they aren't all this year's; a quiet "Today" joins them, on the left so the arrows don't move, once it has been moved. The week is kept in the address. Saturday and Sunday appear only when something is planned on one. Each entry is the release link, the destination's code tag and a Status Pill: the release's own status until it starts, then the destination's. Completed releases stay, so past weeks show what went out. Cancelled ones stay on their day too, the release and code in the faint ink of an inactive row, each with a Cancelled pill. Destinations without a date aren't shown. Today says "Today" in ink at 600, never yellow. The pill shares a line with the release and code, so in the grid it is drawn a size smaller (0.75rem, 7px sides, no minimum width) and drops to the next line only where the day is too narrow. Past dates carry no note. At 64rem and below it becomes a list of only the days in use, or "Nothing is planned in these weeks."
- **Recent activity:** the latest ten times anyone created, marked ready, moved back to planning, started, completed, reopened or cancelled a release, newest first. Grouped by the reader's own day under a small Poppins 600 ink heading ("Today", "Yesterday", then the date) with a solid hairline between days. Each line is the time, the release link, and what happened and who did it in muted ("Marked ready by Priya Shah"): an event, not a status, so no pill. Smaller changes stay in the release's History. If it can't load, the section says so with Retry and the rest of Home stays.

### Releases List
A Status select sits beside the search (All, Open, then each status) and is kept in the address; "Completed in the last 90 days" joins it only while a link from Home has chosen it. A data table whose version column is the row's name and its only link: weight 500 like every table's name column, an underline at rest in faint, violet-strong on hover. Status is a Status Pill (Planning neutral, Ready ready, In progress current, Completed success, Cancelled quiet). An Owner column follows Status: the owner's display name in body ink. A Destinations column follows Owner and lists the release's destination codes in its destination order (EU, US, AU), each a small tag: 1.5rem tall, at least 2.25rem wide, 8px sides, Poppins 600 at 0.8125rem with 0.04em tracking in ink, on stone with a hairline border and the 6px radius, wrapping 4px by 8px. Its corners stay square-ish so it never reads as a Status Pill: a code is identity, not state; progress and planned dates belong to the release page. Absence is written in words in faint ("No destinations"). The list stops at Version, Status, Owner, Destinations and Created: the PRs and the components belong to the release page. Dates are right-aligned. Cancelled rows stay in place, faint. The list refreshes every 30 seconds while visible.

### Step Status (release night)
A release runbook step carries its status word in a pill at the row's right, just before its actions, so a destination's progress reads down one column: "Not started", "In progress", "Done", "Skipped", "Failed" in label type (Poppins 500, 13px), centred in a fully rounded pill 24px tall and one width on every row (96px, which fits "In progress" and "Not started"), centred on the title line, 12px before the first button. Every row that can have buttons (people who run the release, and edit mode) holds the actions' widest width (Start or Retry at their 68px minimum, Done at 72px and More at 32px, 8px apart: 188px), so the pills line up in one column on rows with fewer or no buttons and a status change never moves a button; on rows with no actions at all (Readers, a completed or cancelled release) the pill sits at the right edge, still one column. Colour only where it means something, and the word always says it: Done in Success Green on success-tint; In progress in ink on brand yellow (the Stage-Light Rule: it is the current step); Failed in danger on danger-tint, red reserved for Failed alone; Not started in muted inside a hairline outline on panel; Skipped in muted on stone-deep. Every pill clears 4.5:1 (Done and Failed 5.7:1, the rest 7:1 and up). The pill is a label, not a control: not focusable, and aria-hidden, because the line under the sentence speaks the word.

The stamp, the day and time (always both, so it reads the same the morning after: the year too when it is not the current one) and the person separated by a decorative middot ("9 Dec 21:42 · Sam Okafor"), reads in its own column just before the pill, 12px from it: 200px wide on every row (room for the day before the time and a full name, as in "28 Sept 23:59 · Sam Okafor") and left-aligned, so the night reads down the runbook like a log. It is muted body-small on the title's line, on one line, a long name ending in an ellipsis with the whole stamp in its tooltip. Until the step starts the column shows a faint em dash (the system's "not yet" mark, as in a destination's "US —"). The column is drawn only (aria-hidden): under the sentence a line carries the status word and the stamp for assistive tech, visually hidden, so a row is heard once and in place: "Done 9 Dec 21:42 · Sam Okafor". At 48rem and below the column gives way to that line, shown in muted body-small under the sentence (the em dash until the step starts, so starting a step never grows the row). A step that failed and has since moved on says "failed earlier, resolved" under the sentence at every width. A skip or failure reason reads on the line beneath in ink body-small (max 72ch). Notes are one shared text per step, read on the night by everyone who can see the release (Readers and read-only releases included). A step with notes carries a note mark right after its sentence, 4px from it: a page with a folded corner, drawn in muted 16px strokes on a quiet 32 by 24px button that turns violet-strong on stone when pointed at or open (its name, "Notes for …", says what it holds). Pointing at it or focusing it opens a card under it, 6px down (above it when there is no room below): white, a hairline border, 6px radius and the panel lift, up to 24rem wide and 20rem tall (it scrolls past that). The card heads the notes with a caption-muted line, "Notes · Sam Okafor · 21:44" (who last edited them and when; just "Notes" for notes written before that was kept), over the notes in the same Markdown body. A click keeps it open until a second click, Escape, a press elsewhere or focus moving on; leaving the mark closes a card opened by pointing, after a short grace to cross into it. Focus can move into the card's links, and Escape from there returns it to the mark. The card opens in the top layer, placed under the mark and kept with it as the page scrolls, because the phase panel clips its rows. No dots, no row tints, and no number.

**Row actions.** Outside edit mode, people who run the release see the row's actions at its right edge, 8px apart, with the primary always second from the right so Done lines up down the panel:
- Not started: quiet Start, row-primary Done, More.
- In progress: Done, More.
- Failed: quiet Retry (back to in progress), Done, More.
- Done or skipped: More only.

More is the icon button. It is a disclosure, not a floating menu (phase panels clip to their radius): its choices open as a strip under the row on stone, 12px by 24px, right-aligned beneath the button, as small quiet buttons: Skip and Fail where allowed, "Undo back to …" naming where it goes (a finished step returns to in progress if it was started first, else to the start; a failed step has no Undo, Retry is its way back), and Add notes ("Edit notes" once the step has some). Escape closes it and returns focus to More. Readers, and everyone on a completed or cancelled release, see the same rows with no actions. In Planning nothing can be recorded yet: the rows keep only More, holding only the notes choice, and one muted body-small caption above the destination tabs says why to those who record steps: "Steps can be recorded once this release is marked ready." The buttons are left out rather than greyed out on every row. A reason form open when a release goes back to Planning closes, with focus on More; a notes draft stays. In edit mode the row shows Edit / Remove instead, and Remove is gone for a step that has started (it is part of the night's record).

**Reason form.** Skip and Fail ask why inline, in the step panel on stone under the row: a Reason field (max 40rem) with a hint, then a small primary submit ("Skip step", "Mark failed") and a small quiet Cancel. Focus lands in the field; Escape cancels; an empty reason says "Give a reason (up to 500 characters)." under the field. While a form is open the row's own buttons are held (60%, `not-allowed`). The draft lives with the row, so a refresh of the runbook never clears it.

**Notes form.** Add notes or Edit notes in More opens the Markdown field ("Notes", Write / Preview) in the same step panel, max 48rem, with "Save notes" and Cancel; closing it returns focus to More. The row version is taken when it opens, so a save over someone else's newer notes is refused as a conflict (with Reload) rather than overwriting.

**Refused change.** A refusal reads in a strip under its row: danger text on danger tint, a solid danger-line rule on top, 12px by 24px padding (16px sides at 64rem and below). That strip is for real refusals only (a move the server doesn't allow, a read-only release, no permission, no connection). A conflict is news, not a failure, so it takes the same strip in the held caption's register instead: ink on stone under a solid hairline, never danger red, so it can't read as Failed. Its copy is "This step just changed. Showing the latest." and the runbook refreshes beneath it. A refusal that takes the row's actions away (the release locked meanwhile) stays on screen to say why.

**Live.** The release and its runbook refresh every 5 seconds while the page is visible; a status change writes its result straight into the page. A tick never moves the steps under the pointer: the row's own pill and status line confirm it and assistive tech hears it, but it never draws the page's notice above the tabs, and focus handed on to the next Done scrolls only as far as needed to show it.

### Destination Progress
One token per destination: the code, then done over total ("EU 18/18"), or an em dash until a step starts ("US —"); 8px apart, never wrapping. The count is Poppins 500 without the code's tracking. A mark follows only when it needs saying: an authored 12px check in Success Green when every step is done or skipped, an authored 12px warning triangle in Danger when a step has failed. The marks are aria-hidden; the words go to assistive tech ("EU: 18 of 18 done, all done", "US: 3 of 20 done, a step failed", "AU: not started"). The destination switcher's tabs carry the token in place of the bare code, and fold the same words into their names ("Europe (EU), 18 of 18 done, all done"). The same component serves the release page's Destinations section (without the code, since the row names the destination) and the runbook tabs; the releases list shows codes only.

## Do's and Don'ts

### Do:
- **Do** keep to at most one filled violet button in the page head, plus one per open panel (its submit); everything else is quiet. A runbook row's Done is violet in outline, not filled.
- **Do** put destructive actions in a separate danger group, outline-only (danger-quiet) until hover or focus. The exception is a list row's own Remove: a quiet danger Remove beside Edit with `--space-2`, confirmed in the full-width strip under the row.
- **Do** leave deactivated items in place, desaturated, with their status word in its pill.
- **Do** right-align times and other figures that must line up, since Poppins numerals are proportional.
- **Do** separate entries with dashed hairlines and reserve solid hairlines for structural edges.
- **Do** keep state transitions to 160ms ease-out, and drop all motion under prefers-reduced-motion.

### Don't:
- **Don't** use brand yellow for anything but current / next up: not warnings, not highlights, not decoration.
- **Don't** add a second typeface; page titles are Poppins at the headline size.
- **Don't** show position or sequence numbers (margin cue numbers, event ids, row positions) as a visual element. Order is conveyed by order alone; the user finds these numbers unattractive. One exception: a component's Deployment order on the Components page, which is a value people set rather than a position the app worked out. Runbooks and every other list still show order by order alone.
- **Don't** use dots, icons or row tints for status; status is a pill from the one Status Pill family, the word always inside it.
- **Don't** hide or remove deactivated items from lists.
- **Don't** add shadows beyond the panel lift, or lift elements on hover.
- **Don't** add a logo or image mark; the wordmark is the text "Release Manager".
- **Don't** claim tabular figures; Poppins has none.
