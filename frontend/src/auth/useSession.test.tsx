import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { apiFetch } from "../api/client";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { RequireAuth } from "./RequireAuth";
import { useLogout, useSession } from "./useSession";

function Probe() {
  const { me, isLoading } = useSession();
  if (isLoading) return <p>loading</p>;
  return <p>{me ? `me:${me.username}` : "me:null"}</p>;
}

function LogoutHarness() {
  const logout = useLogout();
  const client = useQueryClient();
  return (
    <>
      <button onClick={() => logout.mutate()}>out</button>
      <p>cache:{client.getQueryCache().getAll().length}</p>
    </>
  );
}

function LoginProbe() {
  const location = useLocation();
  return <p>login state:{JSON.stringify(location.state)}</p>;
}

const signedIn = () =>
  server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));

function logoutRoutes() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <RequireAuth>
            <LogoutHarness />
          </RequireAuth>
        }
      />
      <Route path="/login" element={<LoginProbe />} />
    </Routes>
  );
}

function captureCsrf() {
  const seen: { value: string | null | undefined } = { value: undefined };
  server.use(
    http.post("/api/v1/thing", ({ request }) => {
      seen.value = request.headers.get("x-csrf-token");
      return HttpResponse.json({});
    }),
  );
  return seen;
}

describe("useSession", () => {
  it("resolves a 401 from /me to me = null", async () => {
    renderWithProviders(<Probe />);
    expect(await screen.findByText("me:null")).toBeInTheDocument();
  });

  it("uses the csrf token from /me on the next POST", async () => {
    signedIn();
    const seen = captureCsrf();
    renderWithProviders(<Probe />);
    await screen.findByText("me:admin");
    await apiFetch("/api/v1/thing", { method: "POST", body: {} });
    expect(seen.value).toBe("csrf-1");
  });

  it("logout clears the csrf token and lands on /login with no from", async () => {
    signedIn();
    const seen = captureCsrf();
    renderWithProviders(logoutRoutes());
    await userEvent.click(await screen.findByRole("button", { name: "out" }));
    expect(await screen.findByText("login state:null")).toBeInTheDocument();
    await apiFetch("/api/v1/thing", { method: "POST", body: {} });
    expect(seen.value).toBeNull();
  });

  it("logout clears the query cache", async () => {
    signedIn();
    function CacheReader() {
      const client = useQueryClient();
      const [value, setValue] = useState("unread");
      return (
        <>
          <button onClick={() => client.setQueryData(["other"], "secret")}>seed</button>
          <button onClick={() => setValue(String(client.getQueryData(["other"])))}>
            read
          </button>
          <p>other:{value}</p>
        </>
      );
    }
    renderWithProviders(
      <>
        {logoutRoutes()}
        <CacheReader />
      </>,
    );
    await screen.findByRole("button", { name: "out" });
    await userEvent.click(screen.getByRole("button", { name: "seed" }));
    await userEvent.click(screen.getByRole("button", { name: "out" }));
    await screen.findByText("login state:null");
    await userEvent.click(screen.getByRole("button", { name: "read" }));
    expect(screen.getByText("other:undefined")).toBeInTheDocument();
  });

  it("still signs out locally when the logout call fails", async () => {
    signedIn();
    server.use(
      http.post("/api/v1/auth/logout", () => HttpResponse.json({}, { status: 500 })),
    );
    renderWithProviders(logoutRoutes());
    await userEvent.click(await screen.findByRole("button", { name: "out" }));
    expect(await screen.findByText("login state:null")).toBeInTheDocument();
  });

  it("shows a retryable error, not a redirect, when /me fails with a non-401", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json({}, { status: 500 })));
    renderWithProviders(
      <Routes>
        <Route path="/login" element={<div>login page</div>} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <div>content</div>
            </RequireAuth>
          }
        />
      </Routes>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Can't reach Release Manager. Check your connection and try again.",
    );
    expect(screen.queryByText("login page")).not.toBeInTheDocument();

    signedIn();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("content")).toBeInTheDocument());
  });
});
