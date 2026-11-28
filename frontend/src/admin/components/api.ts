import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";

export type CatalogueComponent = components["schemas"]["ComponentOut"];
export type CreateComponentInput = components["schemas"]["CreateComponentRequest"];
export type UpdateComponentInput = components["schemas"]["UpdateComponentRequest"];

const COMPONENTS_KEY = ["components"] as const;

export function useComponents() {
  return useQuery({
    queryKey: COMPONENTS_KEY,
    queryFn: () => apiFetch<CatalogueComponent[]>("/api/v1/components"),
  });
}

/** Every component change also adds an audit event, so both caches go stale. */
function useInvalidateAfterWrite() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: COMPONENTS_KEY }),
      client.invalidateQueries({ queryKey: ["audit"] }),
    ]);
}

export function useCreateComponent() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: (input: CreateComponentInput) =>
      apiFetch<CatalogueComponent>("/api/v1/components", {
        method: "POST",
        body: input,
      }),
    onSuccess: invalidate,
  });
}

export function useUpdateComponent() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateComponentInput & { id: string }) =>
      apiFetch<CatalogueComponent>(`/api/v1/components/${id}`, {
        method: "PATCH",
        body,
      }),
    onSuccess: invalidate,
  });
}
