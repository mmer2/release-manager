import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ApiError, apiFetch, setCsrfToken } from "../api/client";
import { ME_KEY } from "../api/queryClient";
import type { components } from "../api/schema";

export type Me = components["schemas"]["MeResponse"];
export type Role = components["schemas"]["Role"];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  release_admin: "Release Admin",
  contributor: "Contributor",
  reader: "Reader",
};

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

export interface Session {
  me: Me | null;
  isLoading: boolean;
  /** Set when /me failed for a reason other than 401; the user is not signed out. */
  error: Error | null;
  retry: () => void;
}

export function useSession(): Session {
  const query = useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 60_000 });
  return {
    me: query.data ?? null,
    isLoading: query.isPending,
    error: query.isError ? query.error : null,
    retry: () => void query.refetch(),
  };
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
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/v1/auth/logout", { method: "POST" }),
    // Settled, not success: a failed logout call must not strand the user in a half-signed-in UI.
    onSettled: () => {
      // Navigate first so RequireAuth does not redirect with the old location as `from`.
      navigate("/login", { replace: true, state: null });
      setCsrfToken(null);
      // Drop every cached query so the next user never sees the previous user's data.
      client.clear();
      client.setQueryData(ME_KEY, null);
    },
  });
}
