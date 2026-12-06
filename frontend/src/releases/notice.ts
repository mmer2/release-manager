import { createContext, useContext } from "react";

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
}

export const ReleaseNoticeContext = createContext<ReleaseNotice | null>(null);

/** The release page's one always-present status line, shared by every section that writes. */
export function useReleaseNotice(): ReleaseNotice {
  const notice = useContext(ReleaseNoticeContext);
  if (!notice) throw new Error("useReleaseNotice must be used inside the release page.");
  return notice;
}

/** Shown wherever writes that bump the release's row_version wait for the Edit release form. */
export { HELD_REASON } from "../app/PhaseSection";
