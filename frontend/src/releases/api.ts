import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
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
