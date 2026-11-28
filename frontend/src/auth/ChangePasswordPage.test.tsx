import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { apiFetch } from "../api/client";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { ChangePasswordPage } from "./ChangePasswordPage";

function ui() {
  return (
    <Routes>
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route path="/" element={<div>home page</div>} />
      <Route path="/login" element={<div>login page</div>} />
    </Routes>
  );
}

const signedIn = () =>
  server.use(
    http.get("/api/v1/auth/me", () =>
      HttpResponse.json({ ...meFixture, must_change_password: true }),
    ),
  );

async function fill() {
  await userEvent.type(
    await screen.findByLabelText("Current password"),
    "old password 1",
  );
  await userEvent.type(screen.getByLabelText("New password"), "short");
  await userEvent.click(screen.getByRole("button", { name: "Change password" }));
}

describe("ChangePasswordPage", () => {
  it("shows the server field message next to New password", async () => {
    signedIn();
    server.use(
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json(
          {
            error: {
              code: "weak_password",
              message: "Password too weak.",
              fields: [{ field: "new_password", message: "Use at least 12 characters." }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(ui(), "/change-password");
    await fill();
    const input = screen.getByLabelText("New password");
    const message = await screen.findByText("Use at least 12 characters.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
    expect(screen.getByLabelText("Current password")).toHaveValue("");
    expect(input.getAttribute("aria-describedby")).toContain(message.id);
  });

  it("navigates to / on success", async () => {
    signedIn();
    server.use(
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json({ ...meFixture, csrf_token: "csrf-2" }),
      ),
    );
    renderWithProviders(ui(), "/change-password");
    await fill();
    await waitFor(() => expect(screen.getByText("home page")).toBeInTheDocument());
  });

  it("focuses the alert when the error is not tied to a field", async () => {
    signedIn();
    server.use(
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json(
          {
            error: {
              code: "invalid_credentials",
              message: "Current password is incorrect.",
            },
          },
          { status: 401 },
        ),
      ),
    );
    renderWithProviders(ui(), "/change-password");
    await fill();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Current password is incorrect.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("uses the new csrf token from the response on the next POST", async () => {
    signedIn();
    server.use(
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json({ ...meFixture, csrf_token: "csrf-2" }),
      ),
    );
    renderWithProviders(ui(), "/change-password");
    await fill();
    await waitFor(() => expect(screen.getByText("home page")).toBeInTheDocument());
    let seen: string | null = null;
    server.use(
      http.post("/api/v1/thing", ({ request }) => {
        seen = request.headers.get("x-csrf-token");
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/v1/thing", { method: "POST", body: {} });
    expect(seen).toBe("csrf-2");
  });
});
