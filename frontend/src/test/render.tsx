import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { createQueryClient } from "../api/queryClient";
import { MemoryRouter, useLocation } from "react-router-dom";

function LocationProbe() {
  const { pathname, search } = useLocation();
  return (
    <>
      <div data-testid="location">{pathname}</div>
      <div data-testid="location-search">{search}</div>
    </>
  );
}

type Route = string | { pathname: string; state?: unknown };

export function renderWithProviders(ui: ReactElement, route: Route = "/") {
  const client = createQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      {/* As in main.tsx: address changes apply at once, not as a deferred transition. */}
      <MemoryRouter initialEntries={[route]} useTransitions={false}>
        {ui}
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // The client, for tests that need the page's own refresh without waiting for its interval.
  return { ...view, client };
}
