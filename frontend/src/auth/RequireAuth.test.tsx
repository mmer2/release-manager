import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { RequireAuth } from "./RequireAuth";

function LoginProbe() {
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } } | null)?.from;
  return <div>login from:{from?.pathname}</div>;
}

function ui(permission?: string) {
  return (
    <Routes>
      <Route path="/login" element={<LoginProbe />} />
      <Route path="/change-password" element={<div>change password page</div>} />
      <Route
        path="/secret"
        element={
          <RequireAuth permission={permission}>
            <div>secret content</div>
          </RequireAuth>
        }
      />
    </Routes>
  );
}

const signedIn = (overrides: Partial<typeof meFixture> = {}) =>
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ ...meFixture, ...overrides })),
  );

describe("RequireAuth", () => {
  it("redirects to /login without a session", async () => {
    renderWithProviders(ui(), "/secret");
    expect(await screen.findByText("login from:/secret")).toBeInTheDocument();
  });

  it("redirects to /change-password when a change is pending", async () => {
    signedIn({ must_change_password: true });
    renderWithProviders(ui(), "/secret");
    expect(await screen.findByText("change password page")).toBeInTheDocument();
  });

  it("shows the no-access message without the permission", async () => {
    signedIn({ permissions: ["view"] });
    renderWithProviders(ui("manage_users"), "/secret");
    expect(
      await screen.findByText("You don't have access to this page."),
    ).toBeInTheDocument();
    expect(screen.queryByText("secret content")).not.toBeInTheDocument();
  });

  it("renders children when permitted", async () => {
    signedIn();
    renderWithProviders(ui("manage_users"), "/secret");
    expect(await screen.findByText("secret content")).toBeInTheDocument();
  });
});
