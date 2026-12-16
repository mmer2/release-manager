/**
 * The release page keeps its tab and the runbook's destination in the address, so a link can
 * open one destination's runbook, Back returns to where you were, and the view can be shared.
 */
export const TAB_PARAM = "tab";
export const DESTINATION_PARAM = "destination";

/** Navigation state a link sets so the page moves focus to the tab it opened. */
export type FocusTabState = { focusTab: true };

/** The search string that opens a destination's runbook on its release page. */
export function runbookSearch(code: string): string {
  return `?${new URLSearchParams({ [TAB_PARAM]: "runbook", [DESTINATION_PARAM]: code })}`;
}
