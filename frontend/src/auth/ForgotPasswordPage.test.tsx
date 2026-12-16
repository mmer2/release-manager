import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { server } from "../test/server";
import { ForgotPasswordPage } from "./ForgotPasswordPage";

describe("ForgotPasswordPage", () => {
  it("sends the email and shows the same confirmation whatever the server knows", async () => {
    let body: unknown;
    server.use(
      http.post("/api/v1/auth/password-reset/request", async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 202 });
      }),
    );
    renderWithProviders(<ForgotPasswordPage />, "/forgot-password");
    expect(
      screen.getByRole("heading", { name: "Reset your password" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter the email on your account and we'll send you a link."),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Email"), "sam@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(
      await screen.findByText(
        "If an account uses that email, we've sent a link. It expires in 30 minutes.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "No email on your account? Ask an Administrator to reset your password.",
      ),
    ).toBeInTheDocument();
    expect(body).toEqual({ email: "sam@example.com" });
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
  });

  it("shows an invalid email on the field", async () => {
    server.use(
      http.post("/api/v1/auth/password-reset/request", () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_error",
              message: "Check the highlighted fields.",
              fields: [{ field: "email", message: "Enter a valid email address." }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ForgotPasswordPage />, "/forgot-password");
    await userEvent.type(screen.getByLabelText("Email"), "nope");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });
});
