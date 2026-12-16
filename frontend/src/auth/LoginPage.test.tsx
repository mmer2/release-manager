import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { LoginPage } from "./LoginPage";

function ui() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<div>home page</div>} />
      <Route path="/admin/users" element={<div>users page</div>} />
    </Routes>
  );
}

async function submit() {
  await userEvent.type(screen.getByLabelText("Username"), "admin");
  await userEvent.type(screen.getByLabelText("Password"), "correct horse");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("LoginPage", () => {
  it("links to the forgot-password page", () => {
    renderWithProviders(ui(), "/login");
    expect(screen.getByRole("link", { name: "Forgot your password?" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
  });

  it("shows a notice passed from the reset page", () => {
    renderWithProviders(ui(), {
      pathname: "/login",
      state: { notice: "Password changed. Sign in with your new password." },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Password changed. Sign in with your new password.",
    );
  });

  it("labels the inputs and button", () => {
    renderWithProviders(ui(), "/login");
    expect(screen.getByLabelText("Username")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("shows the invalid credentials message in an alert", async () => {
    server.use(
      http.post("/api/v1/auth/login", () =>
        HttpResponse.json(
          {
            error: {
              code: "invalid_credentials",
              message: "Invalid username or password.",
            },
          },
          { status: 401 },
        ),
      ),
    );
    renderWithProviders(ui(), "/login");
    await submit();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid username or password.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("navigates to / on success", async () => {
    server.use(http.post("/api/v1/auth/login", () => HttpResponse.json(meFixture)));
    renderWithProviders(ui(), "/login");
    await submit();
    await waitFor(() => expect(screen.getByText("home page")).toBeInTheDocument());
  });

  it("navigates to the from location on success", async () => {
    server.use(http.post("/api/v1/auth/login", () => HttpResponse.json(meFixture)));
    renderWithProviders(ui(), {
      pathname: "/login",
      state: { from: { pathname: "/admin/users" } },
    });
    await submit();
    await waitFor(() => expect(screen.getByText("users page")).toBeInTheDocument());
  });
});
