# Azure DevOps Pipeline URL on Deploy steps

Date: 2026-12-16
Status: draft for approval

## Intent

On release night, the CloudOps person works down each destination's runbook. For a component that deploys through an Azure DevOps pipeline, the next thing they need after reading "Deploy API V1" is that destination's pipeline run for this release. Today they have to find it in Azure DevOps themselves, or someone has pasted it into the step's instructions, where it's easy to miss.

This feature gives each such Deploy step a dedicated **Azure DevOps Pipeline URL**. An Administrator or Release Administrator fills it in while preparing the runbook. On the night it shows on the step as a link that opens the pipeline in a new tab.

This is also the first place a component's **deployment method** does anything. The field exists today but nothing reads it. Its values are `azure_devops_pipeline` and `bamboo`. New and edited components must have one; older rows may still have none.

## Goals

- A Deploy step for an Azure DevOps component carries its own pipeline URL, **one per destination**, because each region's run is separate.
- Admins and Release Admins set, change or clear it in the destination's runbook edit mode.
- Anyone who can see the runbook can open it, in a new tab, straight from the step row, without opening the step.
- A Deploy step still waiting for its URL is visible as such before the night.

## Non-goals

- Pipeline URLs on template steps, ad hoc steps, or components deployed by **Bamboo** or with no method. A Bamboo plan link could follow the same pattern later.
- A URL on the component in the catalogue (the pipeline definition). The link is to *this release's* run. Could be added later.
- Triggering, polling or reading pipeline status from Azure DevOps. It's only a link (product principle: standalone first).
- Copying one URL to every destination in a single action.

## Anti-goals

- The link must not be mistaken for the step's status. Status stays the Status Pill alone.
- Ops must not need edit mode, or to open the step, to reach the link.

## Decided in conversation

- **What the URL points to:** this release's pipeline run, entered per release. *(user)*
- **Scope:** one URL per destination, on each destination's Deploy step. *(user)*
- **Who edits:** Administrators and Release Administrators only, the same people who can change component steps today. Team Leads who added the component cannot. *(user)*
- **Field name:** "Azure DevOps Pipeline URL". *(user)*
- **Opening:** clicking opens the pipeline in a new tab. *(user)*
- **Approach:** a column on the runbook step (option 1 below). *(user)*

## Approaches

1. **Column on the runbook step (chosen).** Add `pipeline_url` to `runbook_step` and set it through the existing step PATCH. Each destination already has its own Deploy step, so "one per destination" needs nothing extra. The existing `row_version` check, the permission check (`_ensure_may_change`), the read-only release check and the audit diff all apply as they are. Smallest change.
2. **Separate table keyed by release component and release destination.** Would keep a URL if a Deploy step were deleted and recreated. That only happens when a destination is taken off a component, and then the run link is wrong anyway. More code, no real gain.
3. **Keep it in the step's instructions (Markdown).** No schema change, and possible today. But it isn't prominent, isn't tied to the deployment method, and can't show that a URL is missing. Doesn't meet the goals.

## Design

### Data

- Migration `0014`: add `runbook_step.pipeline_url` as `TEXT NOT NULL DEFAULT ''`, matching `instructions_md`/`notes_md`. An empty string means no URL. Existing rows get `''`.
- Model: `pipeline_url: Mapped[str]`, default `""`.

### Validation (`domain/runbooks.py`)

- A non-empty value goes through the same rules as release links (`normalize_link_url` in `domain/releases.py`): trimmed, no whitespace, `http` or `https` with a host, at most 2,000 characters. Same `url_invalid` code, with the message naming the field. *(my call: matching release links. `http` stays allowed because a self-hosted Azure DevOps Server may not be on https. I said "https only" earlier and changed my mind for this reason.)*
- `""` (or only whitespace) clears it.

### API

- `UpdateRunbookStepRequest` gains `pipeline_url: PipelineUrl | None = None`. As with the other fields, omitting it leaves it unchanged, an explicit `null` is a `422`, and `""` clears.
- Service (`update_step` → `save_step_text`): `pipeline_url` joins the `before`/`after` audit diff, so a change writes the existing step-edit audit event with `pipeline_url` in `changes`. A no-op still writes nothing.
- A non-empty `pipeline_url` is **refused** with `422` (`fields: [{"field": "pipeline_url", ...}]`) when the step isn't a component Deploy step, or its component's deployment method isn't `azure_devops_pipeline`. Clearing (`""`) is always allowed, so a URL left behind after the method changed can still be removed. *(my call)*
- Permissions are unchanged. `_ensure_may_change` already lets only `manage_releases` holders change non-ad-hoc steps, and Deploy steps are never ad hoc. Read-only releases are refused by `ensure_writable`.
- `RunbookStepOut` gains `pipeline_url: str`. `StepComponentOut` gains `deployment_method: DeploymentMethod | None`, so the client knows when to offer and show the field without a second request.
- Regenerate `openapi.json` and `schema.ts`.

### Frontend

**Edit mode** (`RunbookStepForm`, editing a Deploy step whose component's method is Azure DevOps Pipeline): an "Azure DevOps Pipeline URL" text field (`type="url"`), below the title and above the instructions. It has a caption hint: "Link to this destination's run for this release." Server field errors show under it. Other steps don't get the field.

**The step row, any mode**, shown only for Azure DevOps Deploy steps:
- **URL set:** an "Open pipeline" link, in the entry link style (underline at rest in faint, violet-strong on hover). It opens in a new tab (`target="_blank" rel="noopener noreferrer"`) with an authored external-link mark, and its accessible name says where it goes, for example "Open pipeline for Deploy API V1, Australia (AU), in Azure DevOps (opens in a new tab)" (it starts with the visible text, WCAG 2.5.3 Label in Name).
- **No URL:** "No pipeline link" in caption muted, so the gap shows while preparing and on the night.
- The link sits on the row itself, not inside the collapsible instructions, and never shares the Status Pill's slot.

Kept or hidden: if the component's method later changes away from Azure DevOps, the stored URL is kept but neither shown nor editable; it comes back if the method is set back. *(my call)*

**Release History:** the step-edit entry names the field "Azure DevOps Pipeline URL" in reader words, like the other step fields.

```
 Deployment                                            (release night)
 ┌──────────────────────────────────────────────────────────────────┐
 │ Deploy API V1                       Open pipeline ↗    [ Done ]  │
 │ Deploy Content Author               No pipeline link   [ Start ] │
 │ Deploy KungFu                                          [ Start ] │  ← Bamboo or no method: nothing shown
 └──────────────────────────────────────────────────────────────────┘
```

`DESIGN.md` gets the field, the row link and the "No pipeline link" state.

### Tests

- **Backend:** set, change, clear; no-op writes no audit event; audit `changes` carries `pipeline_url`; invalid URL is a `422` on `pipeline_url`; refused on template, ad hoc and non-Azure-DevOps Deploy steps but clearing allowed; contributor refused; read-only release refused; stale `row_version` refused; output includes `pipeline_url` and `component.deployment_method`.
- **Frontend:** the field appears only for Azure DevOps Deploy steps; saving sends `pipeline_url`; server error shows under the field; the row link opens in a new tab with its accessible name; "No pipeline link" shows when empty; nothing is shown for other steps; a reader sees the link.
- **E2E:** one path. An Admin sets a URL on an Azure DevOps component's Deploy step for one destination, and the link appears on that destination's step only.

## Left to the builder

- Exact placement of the row link alongside the existing row controls, within `DESIGN.md`'s runbook step layout.
- Whether the audit event label needs a new reader-word mapping or reuses the step-edit one.
- The external-link mark's drawing, following the authored 12px marks in Destination Progress.
