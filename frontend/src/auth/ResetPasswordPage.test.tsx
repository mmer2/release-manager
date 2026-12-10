import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { server } from "../test/server";
import { readResetToken } from "./passwordReset";
import { ResetPasswordPage } from "./ResetPasswordPage";

const INVALID = "This reset link has expired or already been used.";

function LoginProbe() {
  const state = useLocation().state as { notice?: string } | null;
  return <p>login page: {state?.notice}</p>;
}

function ui() {
  return (
    <Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/login" element={<LoginProbe />} />
    </Routes>
  );
}

const invalid = () =>
  HttpResponse.json(
    { error: { code: "reset_link_invalid", message: INVALID } },
    { status: 400 },
  );

describe("readResetToken", () => {
  it.each(["", "#", "#token=", "#foo=bar"])("returns null for %j", (hash) => {
    expect(readResetToken(hash)).toBeNull();
  });

  it("reads the token", () => {
    expect(readResetToken("#token=abc")).toBe("abc");
  });
});

describe("ResetPasswordPage", () => {
  it("sets a new password and returns to sign in with a notice", async () => {
    let checked: string | null = null;
    let confirmed: unknown;
    server.use(
      http.post("/api/v1/auth/password-reset/check", async ({ request }) => {
        // In the body: a query string would put the live token in the access log.
        expect(new URL(request.url).search).toBe("");
        checked = ((await request.json()) as { token: string }).token;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("/api/v1/auth/password-reset/confirm", async ({ request }) => {
        confirmed = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(ui(), "/reset-password#token=abc");
    await userEvent.type(
      await screen.findByLabelText("New password"),
      "a-brand-new-passphrase",
    );
    expect(
      screen.getByRole("heading", { name: "Set a new password" }),
    ).toBeInTheDocument();
    expect(checked).toBe("abc");
    await userEvent.type(
      screen.getByLabelText("Confirm new password"),
      "a-brand-new-passphrase",
    );
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(
      await screen.findByText(
        "login page: Password changed. Sign in with your new password.",
      ),
    ).toBeInTheDocument();
    expect(confirmed).toEqual({ token: "abc", new_password: "a-brand-new-passphrase" });
  });

  it("catches mismatched passwords before sending", async () => {
    let calls = 0;
    server.use(
      http.post(
        "/api/v1/auth/password-reset/check",
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.post("/api/v1/auth/password-reset/confirm", () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(ui(), "/reset-password#token=abc");
    await userEvent.type(
      await screen.findByLabelText("New password"),
      "a-brand-new-passphrase",
    );
    await userEvent.type(
      screen.getByLabelText("Confirm new password"),
      "something-else-entirely",
    );
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText("The passwords don't match.")).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("shows password rule errors on the field", async () => {
    server.use(
      http.post(
        "/api/v1/auth/password-reset/check",
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.post("/api/v1/auth/password-reset/confirm", () =>
        HttpResponse.json(
          {
            error: {
              code: "weak_password",
              message: "Use at least 12 characters.",
              fields: [{ field: "new_password", message: "Use at least 12 characters." }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(ui(), "/reset-password#token=abc");
    await userEvent.type(await screen.findByLabelText("New password"), "short");
    await userEvent.type(screen.getByLabelText("Confirm new password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText("Use at least 12 characters.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("New password")).toHaveFocus());
  });

  it("shows the expired state for a link the server rejects", async () => {
    server.use(http.post("/api/v1/auth/password-reset/check", invalid));
    renderWithProviders(ui(), "/reset-password#token=old");
    expect(await screen.findByText(INVALID)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Send a new link" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
  });

  it("shows the expired state without asking the server when the link has no token", async () => {
    let calls = 0;
    server.use(
      http.post("/api/v1/auth/password-reset/check", () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(ui(), "/reset-password");
    expect(await screen.findByText(INVALID)).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("shows the expired state when confirm says the link was used meanwhile", async () => {
    server.use(
      http.post(
        "/api/v1/auth/password-reset/check",
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.post("/api/v1/auth/password-reset/confirm", invalid),
    );
    renderWithProviders(ui(), "/reset-password#token=abc");
    await userEvent.type(
      await screen.findByLabelText("New password"),
      "a-brand-new-passphrase",
    );
    await userEvent.type(
      screen.getByLabelText("Confirm new password"),
      "a-brand-new-passphrase",
    );
    await userEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText(INVALID)).toBeInTheDocument();
  });
});
