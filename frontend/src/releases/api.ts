import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, apiFetch } from "../api/client";
import type { components } from "../api/schema";
import type { PillTone } from "../app/StatusPill";

export type ReleaseSummary = components["schemas"]["ReleaseSummaryOut"];
export type ReleaseActivity = components["schemas"]["ReleaseActivityOut"];
export type Release = components["schemas"]["ReleaseOut"];
export type ReleaseStatus = components["schemas"]["ReleaseStatus"];
export type CreateReleaseInput = components["schemas"]["CreateReleaseRequest"];

export const STATUS_LABEL: Record<ReleaseStatus, string> = {
  planning: "Planning",
  ready: "Ready",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** The pill each release status reads in; yellow only for the release running now. */
export const RELEASE_STATUS_TONE: Record<ReleaseStatus, PillTone> = {
  planning: "neutral",
  ready: "ready",
  in_progress: "current",
  completed: "success",
  cancelled: "quiet",
};

export const RELEASES_KEY = ["releases"] as const;

/** The list is a glance across releases, not the release night itself, so it refreshes less often. */
export const LIST_REFRESH_MS = 30_000;

export function useReleases() {
  return useQuery({
    queryKey: RELEASES_KEY,
    queryFn: useLiveQueryFn<ReleaseSummary[]>(RELEASES_KEY, "/api/v1/releases"),
    refetchInterval: LIST_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

export const RELEASE_ACTIVITY_KEY = ["release-activity"] as const;

/** Read afresh whenever Home opens, the only place it shows, so no write has to refresh it. */
export function useReleaseActivity() {
  return useQuery({
    queryKey: RELEASE_ACTIVITY_KEY,
    queryFn: useLiveQueryFn<ReleaseActivity[]>(
      RELEASE_ACTIVITY_KEY,
      "/api/v1/release-activity",
    ),
    refetchOnMount: "always",
    refetchInterval: LIST_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

/** A new release changes the list and what the audit log shows, so both caches go stale. */
export function useCreateRelease() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateReleaseInput) =>
      apiFetch<Release>("/api/v1/releases", { method: "POST", body: input }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: RELEASES_KEY }),
        client.invalidateQueries({ queryKey: ["audit"] }),
      ]),
  });
}

export type Person = components["schemas"]["PersonOut"];

/** The server's words for an owner who can't own releases; the forms say the same before sending. */
export const OWNER_MESSAGE = "Choose an active Admin or Release Admin.";

/** Who may own a release: active Admins and Release Admins, in name order. */
export function useOwnerCandidates() {
  return useQuery({
    queryKey: ["owner-candidates"],
    queryFn: () => apiFetch<Person[]>("/api/v1/releases/owner-candidates"),
  });
}

/** Versions are restricted to URL-safe characters, but encode anyway so a path never breaks. */
export function releasePath(version: string): string {
  return `/releases/${encodeURIComponent(version)}`;
}

export type ReleasePullRequest = components["schemas"]["PullRequestOut"];
export type ReleaseEntry = components["schemas"]["ReleaseComponentOut"];
export type ReleaseDestination = components["schemas"]["ReleaseDestinationOut"];
type HistoryPage = components["schemas"]["HistoryPage"];

const releaseKey = (version: string) => [...RELEASES_KEY, version] as const;
const releaseApi = (version: string) => `/api/v1/releases/${encodeURIComponent(version)}`;

/** A completed or cancelled release accepts no writes except reopen. */
export function isReadOnly(release: Release): boolean {
  return release.status === "completed" || release.status === "cancelled";
}

/** The plan (details, PRs, destinations, components, runbook) can change only in Planning. */
export function isPlanOpen(release: Release): boolean {
  return release.status === "planning";
}

/** Release night is watched as it happens: the release and its runbook refresh this often. */
export const LIVE_REFRESH_MS = 5_000;

/**
 * Refreshes while the page is visible. A refresh of data already on screen is marked background,
 * so a page left open does not keep an idle session alive; the first load is the person's own.
 */
function useLiveQueryFn<T>(key: readonly unknown[], path: string) {
  const client = useQueryClient();
  return () => apiFetch<T>(path, { background: client.getQueryData(key) !== undefined });
}

/** Groups a release's step status changes, so its refreshes can wait for them. */
const stepStatusKey = (version: string) => ["step-status", version] as const;

/**
 * The refresh interval, paused while a status change or a runbook write (add, edit, remove,
 * reorder) is in flight: a refresh sent during the request can land after the change is on the
 * page (a reorder shows its order at once) and briefly show the state from before it.
 */
function useLiveInterval(version: string): number | false {
  const ticking = useIsMutating({ mutationKey: stepStatusKey(version) }) > 0;
  const restructuring = useIsMutating({ mutationKey: runbookKey(version) }) > 0;
  return ticking || restructuring ? false : LIVE_REFRESH_MS;
}

export function useRelease(version: string) {
  const key = releaseKey(version);
  return useQuery({
    queryKey: key,
    queryFn: useLiveQueryFn<Release>(key, releaseApi(version)),
    refetchInterval: useLiveInterval(version),
    refetchIntervalInBackground: false,
  });
}

const HISTORY_PAGE_SIZE = 50;

export function useReleaseHistory(version: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...releaseKey(version), "history"],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
      if (pageParam) params.set("cursor", pageParam);
      return apiFetch<HistoryPage>(`${releaseApi(version)}/history?${params}`);
    },
    getNextPageParam: (last) => last.next_cursor,
  });
}

interface WriteOptions<TInput> {
  /** Groups writes so a page can hold its controls while any of them is in flight. */
  mutationKey?: readonly unknown[];
  /** Shows the write's result at once; returns how to put the previous state back on failure. */
  optimistic?: (input: TInput) => Promise<() => void>;
}

/**
 * Every release write is audited and can change the list's status, branch or component count,
 * so the release (detail, runbook, history, list) and the audit log all go stale: they all sit
 * under RELEASES_KEY. Awaited, so a mutation only settles once the page shows the stored state.
 */
function useReleaseWrite<TInput, TOutput>(
  version: string,
  request: (input: TInput) => { path: string; method: string; body?: unknown },
  { mutationKey, optimistic }: WriteOptions<TInput> = {},
) {
  const client = useQueryClient();
  return useMutation({
    mutationKey,
    mutationFn: (input: TInput) => {
      const { path, method, body } = request(input);
      return apiFetch<TOutput>(`${releaseApi(version)}${path}`, { method, body });
    },
    onMutate: optimistic ? (input: TInput) => optimistic(input) : undefined,
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: RELEASES_KEY }),
        client.invalidateQueries({ queryKey: ["audit"] }),
      ]),
    // A conflict means the page was showing a stale release (its status, components or row
    // version), so refetch to drop controls and options the server no longer allows. The
    // server's message stays on screen: this does not clear the mutation error.
    onError: (error, _input, undo) => {
      if (typeof undo === "function") undo();
      if (error instanceof ApiError && error.status === 409) {
        // Exact: the release is what drives the controls. The runbook catches up on its next
        // poll, or at once when the person chooses Reload beside a runbook conflict.
        void client.invalidateQueries({ queryKey: releaseKey(version), exact: true });
      }
    },
  });
}

export function useUpdateRelease(version: string) {
  return useReleaseWrite<components["schemas"]["UpdateReleaseRequest"], Release>(
    version,
    (body) => ({ path: "", method: "PATCH", body }),
  );
}

type Transition = components["schemas"]["TransitionRequest"];

export function useCancelRelease(version: string) {
  return useReleaseWrite<Transition, Release>(version, (body) => ({
    path: "/cancel",
    method: "POST",
    body,
  }));
}

export function useReopenRelease(version: string) {
  return useReleaseWrite<Transition, Release>(version, (body) => ({
    path: "/reopen",
    method: "POST",
    body,
  }));
}

/** Opens the runbook: only a release in planning. */
export function useMarkReady(version: string) {
  return useReleaseWrite<{ row_version: number }, Release>(version, (body) => ({
    path: "/ready",
    method: "POST",
    body,
  }));
}

/** Opens the plan again: a release that is ready or in progress. */
export function useReturnToPlanning(version: string) {
  return useReleaseWrite<{ row_version: number }, Release>(version, (body) => ({
    path: "/planning",
    method: "POST",
    body,
  }));
}

/** Only a release in progress with every destination done; the server checks both. */
export function useCompleteRelease(version: string) {
  return useReleaseWrite<{ row_version: number }, Release>(version, (body) => ({
    path: "/complete",
    method: "POST",
    body,
  }));
}

export function useAddPullRequest(version: string) {
  return useReleaseWrite<components["schemas"]["PullRequestRequest"], ReleasePullRequest>(
    version,
    (body) => ({ path: "/pull-requests", method: "POST", body }),
  );
}

export function useUpdatePullRequest(version: string) {
  return useReleaseWrite<
    components["schemas"]["PullRequestRequest"] & { id: string },
    ReleasePullRequest
  >(version, ({ id, ...body }) => ({
    path: `/pull-requests/${encodeURIComponent(id)}`,
    method: "PATCH",
    body,
  }));
}

export function useRemovePullRequest(version: string) {
  return useReleaseWrite<string, void>(version, (id) => ({
    path: `/pull-requests/${encodeURIComponent(id)}`,
    method: "DELETE",
  }));
}

export function useAddReleaseComponent(version: string) {
  return useReleaseWrite<components["schemas"]["AddComponentRequest"], ReleaseEntry>(
    version,
    (body) => ({
      path: "/components",
      method: "POST",
      body,
    }),
  );
}

export function useRemoveReleaseComponent(version: string) {
  return useReleaseWrite<string, void>(version, (entryId) => ({
    path: `/components/${encodeURIComponent(entryId)}`,
    method: "DELETE",
  }));
}

/** Destination ids here are release-destination ids (ReleaseOut.destinations[].id). */
export function useSetComponentDestinations(version: string) {
  return useReleaseWrite<
    { entryId: string } & components["schemas"]["SetComponentDestinationsRequest"],
    ReleaseEntry
  >(version, ({ entryId, ...body }) => ({
    path: `/components/${encodeURIComponent(entryId)}/destinations`,
    method: "PUT",
    body,
  }));
}

export function useAddReleaseDestination(version: string) {
  return useReleaseWrite<
    components["schemas"]["AddReleaseDestinationRequest"],
    ReleaseDestination
  >(version, (body) => ({ path: "/destinations", method: "POST", body }));
}

/** A null planned_on clears the date. */
export function usePlanReleaseDestination(version: string) {
  return useReleaseWrite<{ id: string; planned_on: string | null }, ReleaseDestination>(
    version,
    ({ id, planned_on }) => ({
      path: `/destinations/${encodeURIComponent(id)}`,
      method: "PATCH",
      body: { planned_on },
    }),
  );
}

export function useRemoveReleaseDestination(version: string) {
  return useReleaseWrite<string, void>(version, (id) => ({
    path: `/destinations/${encodeURIComponent(id)}`,
    method: "DELETE",
  }));
}

export type Runbook = components["schemas"]["RunbookOut"];
export type RunbookDestination = components["schemas"]["RunbookDestinationOut"];
export type RunbookStep = components["schemas"]["RunbookStepOut"];
export type RunbookPhase = components["schemas"]["RunbookPhase"];

export const RUNBOOK_PHASES: RunbookPhase[] = [
  "pre_deployment",
  "deployment",
  "post_deployment",
];

export const RUNBOOK_PHASE_LABEL: Record<RunbookPhase, string> = {
  pre_deployment: "Pre-deployment",
  deployment: "Deployment",
  post_deployment: "Post-deployment",
};

export const runbookKey = (version: string) =>
  [...releaseKey(version), "runbook"] as const;

/** Loaded the first time the tab is shown; refreshed by release writes and while visible. */
export function useRunbook(version: string, enabled: boolean) {
  const key = runbookKey(version);
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: useLiveQueryFn<Runbook>(key, `${releaseApi(version)}/runbook`),
    refetchInterval: useLiveInterval(version),
    refetchIntervalInBackground: false,
  });
}

/** True while any runbook write is in flight; reordering and removing wait for it. */
export function useRunbookWritePending(version: string) {
  return useIsMutating({ mutationKey: runbookKey(version) }) > 0;
}

/** Destination ids are release-destination ids; empty means every destination. */
export function useAddRunbookStep(version: string) {
  // Notes are written on the night through the notes endpoint; adding a step never sends them.
  return useReleaseWrite<
    Omit<components["schemas"]["AddRunbookStepRequest"], "notes_md">,
    RunbookStep[]
  >(version, (body) => ({ path: "/runbook/steps", method: "POST", body }), {
    mutationKey: runbookKey(version),
  });
}

export function useUpdateRunbookStep(version: string) {
  return useReleaseWrite<
    components["schemas"]["UpdateRunbookStepRequest"] & { id: string },
    RunbookStep
  >(
    version,
    ({ id, ...body }) => ({
      path: `/runbook/steps/${encodeURIComponent(id)}`,
      method: "PATCH",
      body,
    }),
    { mutationKey: runbookKey(version) },
  );
}

export function useRemoveRunbookStep(version: string) {
  return useReleaseWrite<{ id: string; row_version: number }, void>(
    version,
    ({ id, row_version }) => ({
      path: `/runbook/steps/${encodeURIComponent(id)}?row_version=${row_version}`,
      method: "DELETE",
    }),
    { mutationKey: runbookKey(version) },
  );
}

type ReorderRunbook = components["schemas"]["ReorderRunbookRequest"];

/** Shows the dropped order at once; waiting for the round trip would snap the row back first. */
export function useReorderRunbook(version: string) {
  const client = useQueryClient();
  const key = runbookKey(version);
  return useReleaseWrite<ReorderRunbook, RunbookDestination>(
    version,
    (body) => ({ path: "/runbook/order", method: "POST", body }),
    {
      mutationKey: key,
      optimistic: async ({ release_destination_id, phase, ids }) => {
        await client.cancelQueries({ queryKey: key });
        const previous = client.getQueryData<Runbook>(key);
        if (previous) {
          client.setQueryData<Runbook>(key, {
            destinations: previous.destinations.map((rd) => {
              if (rd.id !== release_destination_id) return rd;
              const byId = new Map(rd.phases[phase].map((s) => [s.id, s]));
              const steps = ids.flatMap((id) => byId.get(id) ?? []);
              return { ...rd, phases: { ...rd.phases, [phase]: steps } };
            }),
          });
        }
        return () => {
          if (previous) client.setQueryData(key, previous);
        };
      },
    },
  );
}

export type StepStatus = components["schemas"]["StepStatus"];
export type DestinationProgressData = components["schemas"]["DestinationProgressOut"];
type StepStatusOut = components["schemas"]["StepStatusOut"];

export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
  skipped: "Skipped",
  failed: "Failed",
};

/** Puts a changed step into the runbook cache in its place. */
function withStep(runbook: Runbook, step: RunbookStep): Runbook {
  return {
    destinations: runbook.destinations.map((rd) => ({
      ...rd,
      phases: {
        pre_deployment: rd.phases.pre_deployment.map((s) =>
          s.id === step.id ? step : s,
        ),
        deployment: rd.phases.deployment.map((s) => (s.id === step.id ? step : s)),
        post_deployment: rd.phases.post_deployment.map((s) =>
          s.id === step.id ? step : s,
        ),
      },
    })),
  };
}

/** The progress fields a destination carries on both the release and its runbook. */
function progressFields({
  status,
  done_count,
  total_count,
  started_at,
  completed_at,
}: DestinationProgressData) {
  return { status, done_count, total_count, started_at, completed_at };
}

/**
 * The history, the releases list and the audit log show status changes, so they go stale. Not
 * awaited: the step itself is already written into the page, and the row must not wait (held,
 * with polling paused) on refetches of other views.
 */
function staleAfterStepWrite(client: ReturnType<typeof useQueryClient>, version: string) {
  void client.invalidateQueries({ queryKey: [...releaseKey(version), "history"] });
  void client.invalidateQueries({ queryKey: RELEASES_KEY, exact: true });
  void client.invalidateQueries({ queryKey: ["audit"] });
}

/**
 * Moves one step to another status. Each row owns its own mutation, so rows tick independently.
 * The response carries everything the page shows about the change (the step, its destination's
 * progress, the release's status), so it is written straight into the caches and the row is free
 * at once; only the release is fetched again, in the background, for what the server derives from
 * it (can_complete). A conflict means the page
 * was out of date: it refetches and keeps the message.
 */
export function useChangeStepStatus(version: string) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: stepStatusKey(version),
    mutationFn: ({ stepId, ...body }: { stepId: string } & StepStatusRequest) =>
      apiFetch<StepStatusOut>(
        `${releaseApi(version)}/runbook/steps/${encodeURIComponent(stepId)}/status`,
        { method: "POST", body },
      ),
    // A refresh already on its way would land after this write with the old status.
    onMutate: () =>
      Promise.all([
        client.cancelQueries({ queryKey: runbookKey(version), exact: true }),
        client.cancelQueries({ queryKey: releaseKey(version), exact: true }),
      ]),
    onSuccess: ({ step, destination, release }) => {
      client.setQueryData<Runbook>(runbookKey(version), (runbook) => {
        if (!runbook) return runbook;
        const next = withStep(runbook, step);
        return {
          destinations: next.destinations.map((rd) =>
            rd.id === destination.id ? { ...rd, ...progressFields(destination) } : rd,
          ),
        };
      });
      client.setQueryData<Release>(releaseKey(version), (current) =>
        current
          ? {
              ...current,
              status: release.status,
              row_version: release.row_version,
              destinations: current.destinations.map((d) =>
                d.id === destination.id ? { ...d, ...progressFields(destination) } : d,
              ),
            }
          : current,
      );
      staleAfterStepWrite(client, version);
      // The status and progress are written above; whether the release can now be marked
      // complete is the server's call, so the release itself is fetched again too (not awaited,
      // so the row is free again as soon as the change is on the page).
      void client.invalidateQueries({ queryKey: releaseKey(version), exact: true });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: runbookKey(version), exact: true });
        void client.invalidateQueries({ queryKey: releaseKey(version), exact: true });
      }
    },
  });
}

type StepStatusRequest = components["schemas"]["StepStatusRequest"];

/** Notes are the one part of a step anyone running the release may change. */
export function useUpdateStepNotes(version: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      stepId,
      ...body
    }: { stepId: string } & components["schemas"]["StepNotesRequest"]) =>
      apiFetch<RunbookStep>(
        `${releaseApi(version)}/runbook/steps/${encodeURIComponent(stepId)}/notes`,
        { method: "PATCH", body },
      ),
    onMutate: () => client.cancelQueries({ queryKey: runbookKey(version), exact: true }),
    onSuccess: (step) => {
      client.setQueryData<Runbook>(runbookKey(version), (runbook) =>
        runbook ? withStep(runbook, step) : runbook,
      );
      staleAfterStepWrite(client, version);
    },
  });
}
