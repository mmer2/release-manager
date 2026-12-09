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
// Notes are written on release night, so the template never sends them (the server defaults them).
export type CreateStepInput = Omit<
  components["schemas"]["CreateTemplateStepRequest"],
  "notes_md"
>;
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

export type Layout = Record<TemplatePhase, string[]>;

/** The template rearranged to a layout of ids per phase; a step's phase follows its list. */
export function withLayout(steps: TemplateStep[], layout: Layout): TemplateStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const place = (phase: TemplatePhase) =>
    layout[phase]
      .map((id) => byId.get(id))
      .filter((s) => s !== undefined)
      .map((s) => (s.phase === phase ? s : { ...s, phase }));
  return [...place("pre_deployment"), ...place("post_deployment")];
}

/** Shows the dropped layout at once; waiting for the round trip would snap the row back first. */
function useOptimisticLayout() {
  const client = useQueryClient();
  return async (layout: Layout) => {
    await client.cancelQueries({ queryKey: TEMPLATE_KEY });
    const previous = client.getQueryData<TemplateStep[]>(TEMPLATE_KEY);
    if (previous) client.setQueryData(TEMPLATE_KEY, withLayout(previous, layout));
    return { previous };
  };
}

export function useReorderSteps() {
  const client = useQueryClient();
  const optimistic = useOptimisticLayout();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: ({ input }: { input: ReorderInput; layout: Layout }) =>
      apiFetch<TemplateStep[]>(`${BASE}/order`, { method: "POST", body: input }),
    onMutate: ({ layout }) => optimistic(layout),
    onError: (_error, _vars, context) => {
      if (context?.previous) client.setQueryData(TEMPLATE_KEY, context.previous);
    },
    onSuccess: (steps) => {
      client.setQueryData(TEMPLATE_KEY, steps);
      return client.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export interface MoveInput {
  step: TemplateStep;
  target: TemplatePhase;
  /** The target phase in the order the user dropped into. */
  ids: string[];
  /** The target phase's order before the move. */
  before: string[];
  layout: Layout;
}

/**
 * Moving a step to the other phase is two writes: the PATCH appends it to the end of the target
 * phase, then an order puts it where it was dropped. Either can fail on its own, so the server's
 * list is refetched afterwards rather than guessed.
 */
export function useMoveStep() {
  const invalidate = useInvalidateAfterWrite();
  const optimistic = useOptimisticLayout();
  return useMutation({
    mutationKey: TEMPLATE_KEY,
    mutationFn: async ({ step, target, ids, before }: MoveInput) => {
      await apiFetch<TemplateStep>(`${BASE}/steps/${step.id}`, {
        method: "PATCH",
        body: { row_version: step.row_version, phase: target },
      });
      const appended = [...before, step.id];
      // Dropped at the end: the PATCH already put it there.
      if (ids.every((id, i) => id === appended[i])) return;
      await apiFetch<TemplateStep[]>(`${BASE}/order`, {
        method: "POST",
        body: { phase: target, ids, expected_ids: appended },
      });
    },
    onMutate: ({ layout }) => optimistic(layout),
    onSettled: invalidate,
  });
}
