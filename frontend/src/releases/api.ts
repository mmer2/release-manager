import {
  useInfiniteQuery,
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

/**
 * Every release write is audited and can change the list's status, branch or component count,
 * so the release (detail, history, list) and the audit log all go stale. Awaited, so a mutation
 * only settles once the page shows the stored state.
 */
function useReleaseWrite<TInput, TOutput>(
  version: string,
  request: (input: TInput) => { path: string; method: string; body?: unknown },
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => {
      const { path, method, body } = request(input);
      return apiFetch<TOutput>(`${releaseApi(version)}${path}`, { method, body });
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: RELEASES_KEY }),
        client.invalidateQueries({ queryKey: ["audit"] }),
      ]),
    // A conflict means the page was showing a stale release (its status, components or row
    // version), so refetch to drop controls and options the server no longer allows. The
    // server's message stays on screen: this does not clear the mutation error.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: releaseKey(version) });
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
