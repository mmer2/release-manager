import { createContext, useContext, useEffect, useId } from "react";

export interface ReleaseNotice {
  /** Called as a write starts, so the same message twice in a row is announced again. */
  clear: () => void;
  announce: (message: string) => void;
  /**
   * Read out without drawing the line. For changes the page already shows where they happened
   * (a step's status line): the visible notice sits above the runbook, so filling and clearing it
   * on every tick would move each step under the pointer. "" clears it, as a write starts.
   */
  speak: (message: string) => void;
  /** Must be stable. See useReleaseDraft. */
  reportDraft: (key: string, unsaved: boolean) => void;
}

export const ReleaseNoticeContext = createContext<ReleaseNotice | null>(null);

/** The release page's one always-present status line, shared by every section that writes. */
export function useReleaseNotice(): ReleaseNotice {
  const notice = useContext(ReleaseNoticeContext);
  if (!notice) throw new Error("useReleaseNotice must be used inside the release page.");
  return notice;
}

/**
 * Tells the page this section has unsaved input. Marking ready and going back to planning close
 * every form, so the page holds both until the input is saved or cancelled.
 */
export function useReleaseDraft(unsaved: boolean) {
  const { reportDraft } = useReleaseNotice();
  const key = useId();
  useEffect(() => {
    reportDraft(key, unsaved);
    return () => reportDraft(key, false);
  }, [key, unsaved, reportDraft]);
}

/** Shown wherever writes that bump the release's row_version wait for the Edit release form. */
export { HELD_REASON } from "../app/PhaseSection";
