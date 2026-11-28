import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError, setCsrfToken } from "./client";

export const ME_KEY = ["me"] as const;

/**
 * App-wide query client. Any request can discover that the session ended or the role changed,
 * so every failure is checked here instead of in each page.
 *
 * Keyed on the error code, not the HTTP status: a wrong current password on change-password is
 * also a 401 (`invalid_credentials`) and must not sign the user out.
 */
export function createQueryClient(): QueryClient {
  const onError = (error: unknown) => {
    if (!(error instanceof ApiError)) return;
    if (error.code === "unauthenticated") {
      setCsrfToken(null);
      // RequireAuth sees no session and redirects to /login, remembering where the user was.
      client.setQueryData(ME_KEY, null);
    } else if (error.code === "forbidden") {
      // Role or permissions changed (possibly an admin demoting themselves): refresh nav and gates.
      void client.invalidateQueries({ queryKey: ME_KEY });
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return client;
}
