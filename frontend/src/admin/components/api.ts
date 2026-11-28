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

export type DeploymentMethod = NonNullable<CatalogueComponent["deployment_method"]>;

/** One source for the wording of each method, shared by the form, the table and the audit log. */
export const DEPLOYMENT_METHOD_LABELS: Record<DeploymentMethod, string> = {
  azure_devops_pipeline: "Azure DevOps Pipeline",
  bamboo: "Bamboo",
};

export const DEPLOYMENT_METHODS = Object.keys(
  DEPLOYMENT_METHOD_LABELS,
) as DeploymentMethod[];
