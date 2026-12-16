import { useMutation, useQuery } from "@tanstack/react-query";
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
