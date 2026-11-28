import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";

export type Destination = components["schemas"]["DestinationOut"];
export type CreateDestinationInput = components["schemas"]["CreateDestinationRequest"];
export type UpdateDestinationInput = components["schemas"]["UpdateDestinationRequest"];

const DESTINATIONS_KEY = ["destinations"] as const;

export function useDestinations() {
  return useQuery({
    queryKey: DESTINATIONS_KEY,
    queryFn: () => apiFetch<Destination[]>("/api/v1/destinations"),
  });
}

/** Every destination change also adds an audit event, so both caches go stale. */
function useInvalidateAfterWrite() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: DESTINATIONS_KEY }),
      client.invalidateQueries({ queryKey: ["audit"] }),
    ]);
}

export function useCreateDestination() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: (input: CreateDestinationInput) =>
      apiFetch<Destination>("/api/v1/destinations", { method: "POST", body: input }),
    // Returning the promise keeps the mutation pending through the refetch; the double-click
    // guards (isPending) depend on that so a second click cannot act on the stale list.
    onSuccess: invalidate,
  });
}

export function useUpdateDestination() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateDestinationInput & { id: string }) =>
      apiFetch<Destination>(`/api/v1/destinations/${id}`, { method: "PATCH", body }),
    // Returning the promise keeps the mutation pending through the refetch; the double-click
    // guards (isPending) depend on that so a second click cannot act on the stale list.
    onSuccess: invalidate,
  });
}

/**
 * `ids` must list every destination, archived ones included, in the new order. `expectedIds` is
 * the order the client rendered, so a stale page cannot overwrite another admin's reorder.
 */
export function useReorderDestinations() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: ({ ids, expectedIds }: { ids: string[]; expectedIds: string[] }) =>
      apiFetch<Destination[]>("/api/v1/destinations/reorder", {
        method: "POST",
        body: { ids, expected_ids: expectedIds },
      }),
    // Returning the promise keeps the mutation pending through the refetch; the double-click
    // guards (isPending) depend on that so a second click cannot act on the stale list.
    onSuccess: invalidate,
  });
}
