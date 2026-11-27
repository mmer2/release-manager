import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch, setCsrfToken } from "../api/client";
import type { components } from "../api/schema";

export type Me = components["schemas"]["MeResponse"];
export type Role = components["schemas"]["Role"];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  release_admin: "Release Admin",
  contributor: "Contributor",
  reader: "Reader",
};

const ME_KEY = ["me"] as const;

async function fetchMe(): Promise<Me | null> {
  try {
    const me = await apiFetch<Me>("/api/v1/auth/me");
    setCsrfToken(me.csrf_token);
    return me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw e;
  }
}

export function useSession(): { me: Me | null; isLoading: boolean } {
  const query = useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 60_000 });
  return { me: query.data ?? null, isLoading: query.isPending };
}

export function hasPermission(me: Me, permission: string): boolean {
  return me.permissions.includes(permission);
}

function useStoreMe() {
  const client = useQueryClient();
  return (me: Me) => {
    setCsrfToken(me.csrf_token);
    client.setQueryData(ME_KEY, me);
  };
}

export function useLogin() {
  const store = useStoreMe();
  return useMutation({
    mutationFn: (vars: { username: string; password: string }) =>
      apiFetch<Me>("/api/v1/auth/login", { method: "POST", body: vars }),
    onSuccess: store,
  });
}

export function useChangePassword() {
  const store = useStoreMe();
  return useMutation({
    mutationFn: (vars: { current_password: string; new_password: string }) =>
      apiFetch<Me>("/api/v1/auth/change-password", { method: "POST", body: vars }),
    onSuccess: store,
  });
}

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/v1/auth/logout", { method: "POST" }),
    onSuccess: () => {
      setCsrfToken(null);
      // Drop every cached query so the next user never sees the previous user's data.
      client.clear();
      client.setQueryData(ME_KEY, null);
    },
  });
}
