# A working-tool type scale: design (short)

**Date:** 2026-12-06. **Status:** approved by the user from a side-by-side mock (current vs proposed, real pixel sizes).

## Why
The type scale came from the Litmos marketing site: 16px Poppins body (Poppins reads ~1–2px larger than most faces), a ~33px serif page title, a 1.2× step between sizes, 44px controls. Release Manager is a dense working tool — tables of releases, 20-step runbooks scanned on release night — so the scale wastes vertical space and reads oversized.

## What changes
Keep the identity (Poppins, Noto Serif page titles, colours, radii); tighten sizes.

| Token / element | Now | New |
|---|---|---|
| Body, table cells, inputs, row text | 16px (`--text-base`) | 14px |
| Labels, buttons | 14px | 13px |
| Hints, meta lines, table headers | 12px | 12–12.5px (floor 12px) |
| Section headings (`--text-md`) | 19.2px | 16px |
| Page title (`--text-2xl`, serif) | 33px | 25px |
| Primary/quiet buttons, inputs | 44px tall | 38px |
| Small buttons, step Done | 36px | 32px |
| Top bar | 64px | 52px |
| Step ratio | 1.2× | ~1.125× |

Row/cell padding tightens proportionally (as in the mock: table cells ~9px vertical, runbook rows ~10px).

## Approach
- Change the type and control-size tokens in `frontend/src/app/base.css` (`--text-*` and the height/padding values) rather than per-component overrides; replace the few hard-coded sizes (e.g. `0.9375rem`, `0.9em`) with tokens.
- Update DESIGN.md's typography and component tokens to the new values.
- Recapture screenshots of every screen at 1024 and 1440 (route interception) and check nothing wraps, clips or misaligns — tables, the create form, runbook rows, the admin pages, the sign-in page.
- No layout or copy changes beyond what the smaller sizes require.

## Non-goals
- No font change (a more compact body face was offered and not taken).
- No colour or component redesign.

## Sequencing
Its own branch and PR after the release-owner PR merges, since both touch `base.css` and DESIGN.md. The releases-list column removal (Branch, Components) goes into the release-owner branch's final pass, because that branch already reworks the list.

## Testing
Frontend tests are mostly behavioural and shouldn't care; fix any that assert sizes. Visual check via the recaptured screenshots and one Impeccable finish review.
