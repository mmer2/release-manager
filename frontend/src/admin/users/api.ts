import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";
import { ROLE_LABELS, type Role } from "../../auth/useSession";

export type User = components["schemas"]["UserOut"];
export type CreateUserInput = components["schemas"]["CreateUserRequest"];
export type UpdateUserInput = components["schemas"]["UpdateUserRequest"];

export const ROLES = Object.keys(ROLE_LABELS) as Role[];

const USERS_KEY = ["users"] as const;

export function useUsers(enabled = true) {
  return useQuery({
    queryKey: USERS_KEY,
    enabled,
    queryFn: () => apiFetch<User[]>("/api/v1/users"),
  });
}

/** Every user change also changes what the audit log shows, so both caches go stale. */
function useInvalidateAfterWrite() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: USERS_KEY }),
      client.invalidateQueries({ queryKey: ["audit"] }),
    ]);
}

export function useCreateUser() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: (input: CreateUserInput) =>
      apiFetch<User>("/api/v1/users", { method: "POST", body: input }),
    onSuccess: invalidate,
  });
}

export function useUpdateUser() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateUserInput & { id: string }) =>
      apiFetch<User>(`/api/v1/users/${id}`, { method: "PATCH", body }),
    onSuccess: invalidate,
  });
}

export function useResetPassword() {
  const invalidate = useInvalidateAfterWrite();
  return useMutation({
    mutationFn: ({
      id,
      temporary_password,
    }: {
      id: string;
      temporary_password: string;
    }) =>
      apiFetch<User>(`/api/v1/users/${id}/reset-password`, {
        method: "POST",
        body: { temporary_password },
      }),
    onSuccess: invalidate,
  });
}
