import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { errorMessage } from "../app/format";
import { StatusPill } from "../app/StatusPill";
import { TabList, type TabSpec } from "../app/TabList";
import { hasPermission, useSession } from "../auth/useSession";
import {
  isPlanOpen,
  isReadOnly,
  RELEASE_STATUS_TONE,
  STATUS_LABEL,
  useCompleteRelease,
  useRelease,
  useReopenRelease,
  type Release,
  type ReleaseEntry,
} from "./api";
import { EditReleaseForm } from "./EditReleaseForm";
import { ReasonForm } from "./ReasonForm";
import { TAB_PARAM, type FocusTabState } from "./releaseAddress";
import { takesPipelineUrl } from "./PipelineLink";
import { ReleaseCompletion } from "./ReleaseCompletion";
import { ReleaseHistory } from "./ReleaseHistory";
import {
  ReadinessAction,
  LockedLine,
  PausePanel,
  ReadinessPanel,
  ReadinessRefusal,
  readinessFlags,
  useReadiness,
} from "./ReleaseReadiness";
import { ReleaseNoticeContext, type ReleaseNotice } from "./notice";
import { ReleaseOverview, type ReleaseAbilities } from "./ReleaseOverview";
import { RunbookTab, type RunbookAbilities } from "./RunbookTab";

type Tab = "overview" | "runbook" | "history";
const TABS: TabSpec<Tab>[] = [
  { id: "overview", label: "Overview" },
  { id: "runbook", label: "Runbook" },
  { id: "history", label: "History" },
];

/** The tab the address names; anything else is the default, Overview. */
function tabFrom(value: string | null): Tab {
  return TABS.find((t) => t.id === value)?.id ?? "overview";
}

export function ReleasePage() {
  const { version = "" } = useParams();
  const release = useRelease(version);
  const session = useSession();

  // Controls depend on permissions, so wait for both rather than have them pop in.
  if (release.isPending || session.isLoading) {
    return (
      <p className="status-note" role="status">
        Loading release
      </p>
    );
  }
  if (release.error instanceof ApiError && release.error.status === 404) {
    return (
      <>
        <h1 className="page-title">Release not found</h1>
        <p className="page-lede">
          There is no release {version}. <Link to="/releases">Back to Releases</Link>
        </p>
      </>
    );
  }
  if (!release.data) {
    return (
      <div role="alert" className="form-alert session-error">
        <p>{errorMessage(release.error)}</p>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => void release.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }
  return (
    <>
      {/* A failed background refetch keeps the loaded page; it only says the view may be old. */}
      {release.isError && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(release.error)}</p>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => void release.refetch()}
          >
            Retry
          </button>
        </div>
      )}
      <ReleaseView release={release.data} onReload={() => void release.refetch()} />
    </>
  );
}

type Panel = "edit" | "reopen" | "ready" | "pause" | null;

function ReleaseView({ release, onReload }: { release: Release; onReload: () => void }) {
  const { me } = useSession();
  const id = useId();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const tab = tabFrom(params.get(TAB_PARAM));
  // Costly tabs load the first time they are shown, then stay loaded.
  const [seen, setSeen] = useState<Set<Tab>>(() => new Set(["overview", tab]));
  if (!seen.has(tab)) setSeen(new Set(seen).add(tab));
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState("");
  const [spoken, setSpoken] = useState("");
  const [editDirty, setEditDirty] = useState(false);
  // Sections with unsaved input, by the key each reports under.
  const [drafts, setDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const reportDraft = useCallback((key: string, unsaved: boolean) => {
    setDrafts((current) => {
      if (current.has(key) === unsaved) return current;
      const next = new Set(current);
      if (unsaved) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const editButton = useRef<HTMLButtonElement>(null);
  const reopenButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const panelOpener = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const reopen = useReopenRelease(release.version);
  const complete = useCompleteRelease(release.version);
  const readiness = useReadiness(release.version);

  const may = (permission: string) => (me ? hasPermission(me, permission) : false);
  const writable = !isReadOnly(release);
  const planOpen = isPlanOpen(release);
  const can: ReleaseAbilities = {
    manage: writable && may("manage_releases"),
    plan: planOpen && may("manage_releases"),
    addComponents: planOpen && may("add_release_components"),
    removeEntry: (entry: ReleaseEntry) =>
      planOpen &&
      (may("edit_any_release_component") ||
        (may("add_release_components") && entry.added_by.id === me?.id)),
  };
  const runbookCan: RunbookAbilities = {
    reorder: can.plan,
    // A forgotten step can still be added on the night.
    add: (planOpen || release.status === "in_progress") && may("add_release_components"),
    // A contributor may change only the ad hoc steps they added; template and component steps
    // belong to whoever manages the release.
    change: (step) => {
      if (release.status === "in_progress")
        return can.manage && takesPipelineUrl(step) && "pipeline";
      return (
        (can.plan ||
          (can.addComponents &&
            step.source === "ad_hoc" &&
            step.added_by.id === me?.id)) &&
        "all"
      );
    },
    record: writable && release.status !== "planning" && may("update_steps"),
    notes: writable && may("update_steps"),
  };
  const canReopen = !writable && may("reopen_releases");
  const flags = readinessFlags(release);
  const canFlag = can.plan && flags.length > 0;
  const canPause = can.manage && release.status === "in_progress";
  // Closed for good once there is nothing left to flag, so a later flag never opens it by itself.
  if (panel === "ready" && !canFlag) setPanel(null);
  // Likewise once the release is ready: going back to planning starts at rest.
  if ((panel === "edit" && !can.plan) || (panel === "pause" && !canPause)) setPanel(null);
  // A panel for an action the release no longer allows (it changed status) just isn't shown.
  const shownPanel =
    panel === "edit" && can.plan
      ? "edit"
      : panel === "reopen" && canReopen
        ? "reopen"
        : panel === "ready" && canFlag
          ? "ready"
          : panel === "pause" && canPause
            ? "pause"
            : null;

  // Cleared as each write starts, so the same message twice in a row is announced again.
  const notices: ReleaseNotice = {
    clear: () => setNotice(""),
    announce: setNotice,
    speak: setSpoken,
    reportDraft,
  };
  // Writes that bump row_version wait while the Edit release draft has unsaved changes.
  const held = shownPanel === "edit" && editDirty;
  // Marking ready and going back to planning close every form, so any unsaved input holds them.
  const moveHeld = held || drafts.size > 0;

  function closePanel(focus?: HTMLElement | null) {
    setPanel(null);
    queueMicrotask(() => focus?.focus());
  }

  function panelFocusLost() {
    queueMicrotask(() => {
      // Whatever replaced the panel may have taken focus itself (Edit release does).
      if (document.activeElement !== document.body) return;
      // A new status brings a different button, which isn't the one that was pressed.
      const opener = panelOpener.current;
      (opener?.isConnected ? opener : titleRef.current)?.focus();
    });
  }

  // Someone else moving the release on or back takes controls away. If focus was on one of them
  // it goes to the title, not nowhere.
  const lastFocused = useRef<EventTarget | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent) => (lastFocused.current = event.target);
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  const lastStatus = useRef(release.status);
  useEffect(() => {
    const previous = lastStatus.current;
    lastStatus.current = release.status;
    if (previous === release.status) return;
    // The first tick takes no controls away, and the runbook hands focus on by itself.
    if (previous === "ready" && release.status === "in_progress") return;
    // After the runbook's own handoff, which knows the row and so gets there first.
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return;
      const last = lastFocused.current;
      if (last instanceof Node && !last.isConnected) titleRef.current?.focus();
    });
  }, [release.status]);

  function markReady() {
    setNotice("");
    readiness.returnToPlanning.reset();
    readiness.markReady.mutate(
      { row_version: release.row_version },
      {
        onSuccess: (moved) => {
          // The flag panel and an open Edit release form close themselves with Planning.
          setNotice(
            moved.status === "in_progress"
              ? "Release marked ready. It's in progress again."
              : "Release marked ready.",
          );
          queueMicrotask(() => titleRef.current?.focus());
        },
      },
    );
  }

  function returnToPlanning() {
    setNotice("");
    readiness.markReady.reset();
    readiness.returnToPlanning.mutate(
      { row_version: release.row_version },
      {
        onSuccess: () => {
          setNotice("Release moved back to planning.");
          queueMicrotask(() => titleRef.current?.focus());
        },
      },
    );
  }

  // Under the page head on Overview and History. On Runbook it follows the runbook instead, so
  // its arrival on the night never pushes the steps down under the pointer.
  const completion = (
    <ReleaseCompletion
      release={release}
      complete={complete}
      canComplete={can.manage}
      held={held}
      onCompleted={() => {
        setNotice("Release marked complete.");
        queueMicrotask(() => titleRef.current?.focus());
      }}
      onReload={onReload}
    />
  );

  const tabId = (t: Tab) => `${id}-tab-${t}`;
  // A link that opened another tab hid itself, so focus goes to the tab it opened.
  const focusTab = (location.state as FocusTabState | null)?.focusTab === true;
  useEffect(() => {
    if (focusTab) document.getElementById(`${id}-tab-${tab}`)?.focus();
  }, [location.key, focusTab, id, tab]);
  const panelId = (t: Tab) => `${id}-panel-${t}`;

  return (
    <ReleaseNoticeContext.Provider value={notices}>
      <div className="page-head release-head">
        <div className="release-title">
          <h1 className="page-title" ref={titleRef} tabIndex={-1}>
            Release {release.version}
          </h1>
          <StatusPill
            tone={RELEASE_STATUS_TONE[release.status]}
            className="release-status"
          >
            {STATUS_LABEL[release.status]}
          </StatusPill>
        </div>
        {can.manage && (
          <div className="release-head-actions">
            {can.plan && (
              <button
                type="button"
                ref={editButton}
                className="btn btn-quiet"
                aria-expanded={shownPanel === "edit"}
                onClick={() => {
                  setNotice("");
                  setPanel(shownPanel === "edit" ? null : "edit");
                }}
              >
                Edit release
              </button>
            )}
            <ReadinessAction
              release={release}
              readiness={readiness}
              held={moveHeld}
              panelOpen={
                canFlag
                  ? shownPanel === "ready"
                  : canPause
                    ? shownPanel === "pause"
                    : null
              }
              buttonRef={moveButton}
              onMarkReady={() => {
                if (!canFlag) markReady();
                else {
                  setNotice("");
                  panelOpener.current = moveButton.current;
                  setPanel(shownPanel === "ready" ? null : "ready");
                }
              }}
              onReturnToPlanning={() => {
                if (!canPause) returnToPlanning();
                else {
                  setNotice("");
                  panelOpener.current = moveButton.current;
                  setPanel(shownPanel === "pause" ? null : "pause");
                }
              }}
            />
          </div>
        )}
        {canReopen && (
          <button
            type="button"
            ref={reopenButton}
            className="btn btn-quiet"
            aria-expanded={shownPanel === "reopen"}
            onClick={() => {
              setNotice("");
              reopen.reset();
              setPanel(shownPanel === "reopen" ? null : "reopen");
            }}
          >
            Reopen release
          </button>
        )}
        <dl className="panel release-facts">
          <div>
            <dt>Owner</dt>
            <dd className="release-owner">{release.owner.display_name}</dd>
          </div>
          {release.branch && (
            <div>
              <dt>Branch</dt>
              <dd className="release-branch">{release.branch}</dd>
            </div>
          )}
        </dl>
      </div>

      {(can.manage || may("add_release_components")) && (
        <LockedLine release={release} canReturn={can.manage} />
      )}

      {release.status === "cancelled" && release.status_reason && (
        <p className="release-reason">Cancelled: {release.status_reason}</p>
      )}

      <ReadinessRefusal
        release={release}
        readiness={readiness}
        onReload={onReload}
        onDismiss={() => queueMicrotask(() => titleRef.current?.focus())}
      />

      {shownPanel === "ready" && (
        <ReadinessPanel
          flags={flags}
          held={moveHeld}
          busy={readiness.busy}
          onConfirm={markReady}
          onDismiss={() => closePanel(moveButton.current)}
          onFocusLost={panelFocusLost}
        />
      )}
      {shownPanel === "pause" && (
        <PausePanel
          held={moveHeld}
          busy={readiness.busy}
          onConfirm={returnToPlanning}
          onDismiss={() => closePanel(moveButton.current)}
          onFocusLost={panelFocusLost}
        />
      )}

      {tab !== "runbook" && completion}

      {shownPanel === "edit" && (
        <section className="panel inline-panel" aria-label="Edit release details">
          <EditReleaseForm
            release={release}
            onDirtyChange={setEditDirty}
            onSaved={() => closePanel(editButton.current)}
            onCancel={() => closePanel(editButton.current)}
            onReload={() => {
              closePanel(editButton.current);
              onReload();
            }}
          />
        </section>
      )}

      {shownPanel === "reopen" && (
        <div className="panel inline-panel">
          <ReasonForm
            action="Reopen release"
            pendingLabel="Reopening release"
            dismissLabel="Not now"
            tone="primary"
            hint="Kept in the release's history. The release goes back to In progress if any step has run, otherwise to Planning."
            release={release}
            mutation={reopen}
            onDone={() => {
              setNotice("Release reopened.");
              closePanel(titleRef.current);
            }}
            onDismiss={() => closePanel(reopenButton.current)}
            onReload={() => {
              closePanel(reopenButton.current);
              onReload();
            }}
          />
        </div>
      )}

      <p role="status" className="notice">
        {notice}
      </p>
      <p role="status" className="sr-only">
        {spoken}
      </p>

      <TabList
        tabs={TABS}
        selected={tab}
        onSelect={(t) =>
          // Replace, not push: Back should leave the page, not step back through its tabs.
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              if (t === "overview") next.delete(TAB_PARAM);
              else next.set(TAB_PARAM, t);
              return next;
            },
            { replace: true },
          )
        }
        label={`Release ${release.version}`}
        tabId={tabId}
        panelId={panelId}
        className="page-tabs"
        tabClassName="page-tab"
      />
      <div
        role="tabpanel"
        id={panelId("overview")}
        aria-labelledby={tabId("overview")}
        hidden={tab !== "overview"}
        className="tab-panel"
      >
        <ReleaseOverview
          release={release}
          can={can}
          held={held}
          onCancelled={() => {
            setNotice("Release cancelled.");
            // The danger group is gone with the edit controls; the title is the stable place to land.
            queueMicrotask(() => titleRef.current?.focus());
          }}
          onReload={onReload}
        />
      </div>
      <div
        role="tabpanel"
        id={panelId("runbook")}
        aria-labelledby={tabId("runbook")}
        hidden={tab !== "runbook"}
        className="tab-panel"
      >
        <RunbookTab release={release} enabled={seen.has("runbook")} can={runbookCan} />
        {tab === "runbook" && <div className="runbook-completion">{completion}</div>}
      </div>
      <div
        role="tabpanel"
        id={panelId("history")}
        aria-labelledby={tabId("history")}
        hidden={tab !== "history"}
        className="tab-panel"
      >
        <ReleaseHistory version={release.version} enabled={seen.has("history")} />
      </div>
    </ReleaseNoticeContext.Provider>
  );
}
