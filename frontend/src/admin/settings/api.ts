import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import type { components } from "../../api/schema";

export type SystemSettings = components["schemas"]["SystemSettingsOut"];

export function useSystemSettings() {
  return useQuery({
    queryKey: ["system-settings"],
    queryFn: () => apiFetch<SystemSettings>("/api/v1/system-settings"),
  });
}

export function useSendTestEmail() {
  return useMutation({
    mutationFn: () =>
      apiFetch<void>("/api/v1/system-settings/test-email", { method: "POST" }),
  });
}

export type GitHubSettings = components["schemas"]["GitHubSettingsOut"];

const GITHUB = "/api/v1/system-settings/github";

/**
 * Each GitHub write answers with the new settings; they replace the cached ones at once.
 * A refusal can change them too (a refused Test marks the token failed), so re-read either way.
 */
function useGitHubWrite<V>(write: (vars: V) => Promise<GitHubSettings | void>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (github) => {
      if (github) {
        client.setQueryData<SystemSettings>(["system-settings"], (old) =>
          old ? { ...old, github } : old,
        );
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["system-settings"] }),
  });
}

export function useSetGitHubToken() {
  return useGitHubWrite((vars: { token: string; row_version: number }) =>
    apiFetch<GitHubSettings>(`${GITHUB}/token`, { method: "PUT", body: vars }),
  );
}

export function useRemoveGitHubToken() {
  return useGitHubWrite((rowVersion: number) =>
    apiFetch<void>(`${GITHUB}/token?row_version=${rowVersion}`, { method: "DELETE" }),
  );
}

export function useTestGitHubToken() {
  return useGitHubWrite(() =>
    apiFetch<GitHubSettings>(`${GITHUB}/test`, { method: "POST" }),
  );
}

export function useUpdateGitHubSettings() {
  return useGitHubWrite((vars: { recheck_minutes: number; row_version: number }) =>
    apiFetch<GitHubSettings>(GITHUB, { method: "PATCH", body: vars }),
  );
}
