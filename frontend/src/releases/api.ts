import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, apiFetch } from "../api/client";
import type { components } from "../api/schema";

export type ReleaseSummary = components["schemas"]["ReleaseSummaryOut"];
export type Release = components["schemas"]["ReleaseOut"];
export type ReleaseStatus = components["schemas"]["ReleaseStatus"];
export type CreateReleaseInput = components["schemas"]["CreateReleaseRequest"];

export const STATUS_LABEL: Record<ReleaseStatus, string> = {
  planning: "Planning",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const RELEASES_KEY = ["releases"] as const;

export function useReleases() {
  return useQuery({
    queryKey: RELEASES_KEY,
    queryFn: () => apiFetch<ReleaseSummary[]>("/api/v1/releases"),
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

/** Versions are restricted to URL-safe characters, but encode anyway so a path never breaks. */
export function releasePath(version: string): string {
  return `/releases/${encodeURIComponent(version)}`;
}

export type ReleaseLink = components["schemas"]["LinkOut"];
export type ReleaseEntry = components["schemas"]["ReleaseComponentOut"];
export type ReleaseDestination = components["schemas"]["ReleaseDestinationOut"];
type HistoryPage = components["schemas"]["HistoryPage"];

const releaseKey = (version: string) => [...RELEASES_KEY, version] as const;
const releaseApi = (version: string) => `/api/v1/releases/${encodeURIComponent(version)}`;

/** A completed or cancelled release accepts no writes except reopen. */
export function isReadOnly(release: Release): boolean {
  return release.status === "completed" || release.status === "cancelled";
}

export function useRelease(version: string) {
  return useQuery({
    queryKey: releaseKey(version),
    queryFn: () => apiFetch<Release>(releaseApi(version)),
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
        // Exact: a refetched runbook would remount an open step form and lose its draft and
        // this message; the runbook refreshes when the user chooses Reload.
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

export function useAddLink(version: string) {
  return useReleaseWrite<components["schemas"]["CreateLinkRequest"], ReleaseLink>(
    version,
    (body) => ({ path: "/links", method: "POST", body }),
  );
}

export function useUpdateLink(version: string) {
  return useReleaseWrite<
    components["schemas"]["UpdateLinkRequest"] & { id: string },
    ReleaseLink
  >(version, ({ id, ...body }) => ({
    path: `/links/${encodeURIComponent(id)}`,
    method: "PATCH",
    body,
  }));
}

export function useRemoveLink(version: string) {
  return useReleaseWrite<string, void>(version, (id) => ({
    path: `/links/${encodeURIComponent(id)}`,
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

/** Destination ids here are release-destination ids (ReleaseOut.destinations[].id); empty means all. */
export function useSetComponentDestinations(version: string) {
  return useReleaseWrite<{ entryId: string; destination_ids: string[] }, ReleaseEntry>(
    version,
    ({ entryId, destination_ids }) => ({
      path: `/components/${encodeURIComponent(entryId)}/destinations`,
      method: "PUT",
      body: { destination_ids },
    }),
  );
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

/** Loaded the first time the tab is shown; release writes refresh it from then on. */
export function useRunbook(version: string, enabled: boolean) {
  return useQuery({
    queryKey: runbookKey(version),
    enabled,
    queryFn: () => apiFetch<Runbook>(`${releaseApi(version)}/runbook`),
  });
}

/** True while any runbook write is in flight; reordering and removing wait for it. */
export function useRunbookWritePending(version: string) {
  return useIsMutating({ mutationKey: runbookKey(version) }) > 0;
}

/** Destination ids are release-destination ids; empty means every destination. */
export function useAddRunbookStep(version: string) {
  return useReleaseWrite<components["schemas"]["AddRunbookStepRequest"], RunbookStep[]>(
    version,
    (body) => ({ path: "/runbook/steps", method: "POST", body }),
    {
      mutationKey: runbookKey(version),
    },
  );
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
