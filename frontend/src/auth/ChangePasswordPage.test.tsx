import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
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
});
