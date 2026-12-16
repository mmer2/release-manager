import { useMutation, useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";

/** The token from a reset link's fragment ("#token=…"); null when missing or empty. */
export function readResetToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token ? token : null;
}

export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: (vars: { email: string }) =>
      apiFetch<void>("/api/v1/auth/password-reset/request", {
        method: "POST",
        body: vars,
      }),
  });
}

export function useCheckResetToken(token: string | null) {
  return useQuery({
    queryKey: ["password-reset-check", token],
    // A POST so the token travels in the body: query strings are written to the access log.
    queryFn: () =>
      apiFetch<void>("/api/v1/auth/password-reset/check", {
        method: "POST",
        body: { token },
      }).then(() => true),
    enabled: token !== null,
    // A link is checked once on arrival; refetching would only spend rate limit.
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

export function useConfirmPasswordReset() {
  return useMutation({
    mutationFn: (vars: { token: string; new_password: string }) =>
      apiFetch<void>("/api/v1/auth/password-reset/confirm", {
        method: "POST",
        body: vars,
      }),
  });
}
