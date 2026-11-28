import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";

export type AuditEvent = components["schemas"]["AuditEventOut"];
type AuditPage = components["schemas"]["AuditPage"];

export interface AuditFilters {
  /** Person search: who did it or who it was done to, by username or display name. */
  q?: string;
  /** Exact action, or a prefix when it ends in ".". */
  action?: string;
  /** Timezone-aware ISO strings; the server rejects naive ones. */
  occurredFrom?: string;
  /** Exclusive upper bound. */
  occurredTo?: string;
}

const PAGE_SIZE = 50;

function toQuery(filters: AuditFilters, cursor: string | null): string {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (filters.q) params.set("q", filters.q);
  if (filters.action) params.set("action", filters.action);
  if (filters.occurredFrom) params.set("occurred_from", filters.occurredFrom);
  if (filters.occurredTo) params.set("occurred_to", filters.occurredTo);
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

export function useAuditEvents(filters: AuditFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["audit", filters],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiFetch<AuditPage>(`/api/v1/audit-events?${toQuery(filters, pageParam)}`),
    getNextPageParam: (last) => last.next_cursor,
  });
}

export const AUDIT_REFRESH_MS = 5000;

/**
 * Newest page, polled while the tab is visible. Kept apart from the infinite query so a refresh
 * never refetches every loaded page; the page merges genuinely new ids on top.
 */
export function useLatestAuditEvents(
  filters: AuditFilters,
  enabled: boolean,
  intervalMs = AUDIT_REFRESH_MS,
) {
  return useQuery({
    queryKey: ["audit", "latest", filters],
    enabled,
    refetchInterval: intervalMs,
    refetchIntervalInBackground: false,
    // background: true so polling does not keep an idle session alive.
    queryFn: () =>
      apiFetch<AuditPage>(`/api/v1/audit-events?${toQuery(filters, null)}`, {
        background: true,
      }),
  });
}
