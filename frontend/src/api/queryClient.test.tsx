import { useMutation, useQuery } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { RequireAuth } from "../auth/RequireAuth";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { apiFetch } from "./client";

function LoginProbe() {
  const from = (useLocation().state as { from?: { pathname: string } } | null)?.from;
  return <div>login from:{from?.pathname}</div>;
}

function Probe() {
  const query = useQuery({
    queryKey: ["probe"],
    queryFn: () => apiFetch<unknown>("/api/v1/probe"),
  });
  const mutation = useMutation({
    mutationFn: () => apiFetch<unknown>("/api/v1/probe", { method: "POST", body: {} }),
  });
  return (
    <div>
      <span>probe {query.status}</span>
      <button onClick={() => mutation.mutate()}>mutate</button>
    </div>
  );
}

const ui = (
  <Routes>
    <Route path="/login" element={<LoginProbe />} />
    <Route
      path="/page"
      element={
        <RequireAuth>
          <Probe />
        </RequireAuth>
      }
    />
  </Routes>
);

const failure = (status: number, code: string) =>
  HttpResponse.json({ error: { code, message: "Nope." } }, { status });

function signedIn() {
  server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
}

describe("session handling in the query client", () => {
  it("sends the user to /login, remembering the page, when a query finds the session gone", async () => {
    signedIn();
    server.use(http.get("/api/v1/probe", () => failure(401, "unauthenticated")));
    renderWithProviders(ui, "/page");
    expect(await screen.findByText("login from:/page")).toBeInTheDocument();
  });

  it("does the same when a mutation finds the session gone", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/probe", () => HttpResponse.json({})),
      http.post("/api/v1/probe", () => failure(401, "unauthenticated")),
    );
    renderWithProviders(ui, "/page");
    await userEvent.click(await screen.findByRole("button", { name: "mutate" }));
    expect(await screen.findByText("login from:/page")).toBeInTheDocument();
  });

  it("does not sign out on a 401 that is not about the session (wrong current password)", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/probe", () => HttpResponse.json({})),
      http.post("/api/v1/probe", () => failure(401, "invalid_credentials")),
    );
    renderWithProviders(ui, "/page");
    await userEvent.click(await screen.findByRole("button", { name: "mutate" }));
    await waitFor(() => expect(screen.getByText("probe success")).toBeInTheDocument());
    expect(screen.queryByText(/login from/)).toBeNull();
  });

  it("refreshes the session on 403 forbidden so a changed role takes effect", async () => {
    let meCalls = 0;
    server.use(
      http.get("/api/v1/auth/me", () => {
        meCalls += 1;
        return HttpResponse.json(meFixture);
      }),
      http.get("/api/v1/probe", () => failure(403, "forbidden")),
    );
    renderWithProviders(ui, "/page");
    await waitFor(() => expect(meCalls).toBeGreaterThanOrEqual(2));
  });
});
