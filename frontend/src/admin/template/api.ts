import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";

export type TemplateStep = components["schemas"]["TemplateStepOut"];
export type TemplatePhase = components["schemas"]["TemplatePhase"];
export type CreateStepInput = components["schemas"]["CreateTemplateStepRequest"];
export type UpdateStepInput = components["schemas"]["UpdateTemplateStepRequest"];
export type ReorderInput = components["schemas"]["ReorderTemplateRequest"];

const BASE = "/api/v1/runbook-template";
export const TEMPLATE_KEY = ["runbook-template"] as const;

export function useTemplateSteps() {
  return useQuery({
    queryKey: TEMPLATE_KEY,
    queryFn: () => apiFetch<TemplateStep[]>(`${BASE}/steps`),
  });
}

/** True while any template write is in flight; reordering is held until it settles. */
export function useTemplateWritePending() {
  return useIsMutating({ mutationKey: TEMPLATE_KEY }) > 0;
}

/** Every template change also adds an audit event, so both caches go stale. */
function useInvalidateAfterWrite() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: TEMPLATE_KEY }),
      client.invalidateQueries({ queryKey: ["audit"] }),
    ]);
}

export function useCreateStep() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: (input: CreateStepInput) =>
      apiFetch<TemplateStep>(`${BASE}/steps`, { method: "POST", body: input }),
    // Returning the promise keeps the mutation pending through the refetch, so the list the
    // notice describes is already on screen and the double-submit guard covers the gap.
    onSuccess: invalidate,
  });
}

export function useUpdateStep() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: ({ id, ...body }: UpdateStepInput & { id: string }) =>
      apiFetch<TemplateStep>(`${BASE}/steps/${id}`, { method: "PATCH", body }),
    onSuccess: invalidate,
  });
}

export function useDeleteStep() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: ({ id, row_version }: { id: string; row_version: number }) =>
      apiFetch<void>(`${BASE}/steps/${id}?row_version=${row_version}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}

/** Puts one phase's steps in the order of `ids`, leaving the other phase untouched. */
function withPhaseOrder(steps: TemplateStep[], phase: TemplatePhase, ids: string[]) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const reordered = ids.map((id) => byId.get(id)).filter((s) => s !== undefined);
  const pre =
    phase === "pre_deployment"
      ? reordered
      : steps.filter((s) => s.phase === "pre_deployment");
  const post =
    phase === "post_deployment"
      ? reordered
      : steps.filter((s) => s.phase === "post_deployment");
  return [...pre, ...post];
}

export function useReorderSteps() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: (input: ReorderInput) =>
      apiFetch<TemplateStep[]>(`${BASE}/order`, { method: "POST", body: input }),
    // Show the dropped order at once; waiting for the round trip would snap the row back first.
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: TEMPLATE_KEY });
      const previous = client.getQueryData<TemplateStep[]>(TEMPLATE_KEY);
      if (previous) {
        client.setQueryData(
          TEMPLATE_KEY,
          withPhaseOrder(previous, input.phase, input.ids),
        );
      }
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(TEMPLATE_KEY, context.previous);
    },
    onSuccess: (steps) => {
      client.setQueryData(TEMPLATE_KEY, steps);
      return client.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}
