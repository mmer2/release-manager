import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../../test/render";
import { server } from "../../test/server";
import { SystemSettingsPage } from "./SystemSettingsPage";

const configured = {
  app_url: "https://releases.example.com",
  email_configured: true,
  email_from: "Release Manager <releases@example.com>",
  test_recipient: "sam@example.com",
};

function serve(body: object) {
  server.use(http.get("/api/v1/system-settings", () => HttpResponse.json(body)));
}

function row(label: string) {
  const term = screen.getByText(label, { selector: "dt" });
  return term.nextElementSibling as HTMLElement;
}

describe("SystemSettingsPage", () => {
  it("shows how the app is configured", async () => {
    serve(configured);
    renderWithProviders(<SystemSettingsPage />);
    expect(
      await screen.findByRole("heading", { name: "System settings" }),
    ).toBeInTheDocument();
    await screen.findByText("App URL", { selector: "dt" });
    expect(row("App URL")).toHaveTextContent("https://releases.example.com");
    expect(row("Email")).toHaveTextContent("Set up");
    expect(row("Sender address")).toHaveTextContent(
      "Release Manager <releases@example.com>",
    );
  });

  it("says when email is not set up", async () => {
    serve({
      app_url: null,
      email_configured: false,
      email_from: null,
      test_recipient: null,
    });
    renderWithProviders(<SystemSettingsPage />);
    await screen.findByRole("heading", { name: "System settings" });
    expect(
      await screen.findByText("Not set up: emails are written to the app log"),
    ).toBeVisible();
    expect(row("App URL")).toHaveTextContent("Not set");
    expect(row("Sender address")).toHaveTextContent("Not set");
  });

  it("sends a test email to the Administrator", async () => {
    serve(configured);
    let calls = 0;
    server.use(
      http.post("/api/v1/system-settings/test-email", () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Send test email" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Test email sent to sam@example.com.",
    );
    expect(calls).toBe(1);
  });

  it("shows why a test email failed", async () => {
    serve(configured);
    server.use(
      http.post("/api/v1/system-settings/test-email", () =>
        HttpResponse.json(
          {
            error: {
              code: "email_failed",
              message: "The email could not be sent: Resend 403: domain not verified",
            },
          },
          { status: 502 },
        ),
      ),
    );
    renderWithProviders(<SystemSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Send test email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("domain not verified");
  });

  it("needs an email on the Administrator's account", async () => {
    serve({ ...configured, test_recipient: null });
    renderWithProviders(<SystemSettingsPage />);
    const button = await screen.findByRole("button", { name: "Send test email" });
    expect(button).toBeDisabled();
    expect(
      within(button.parentElement!).getByText(
        "Add an email to your account to send a test.",
      ),
    ).toBeInTheDocument();
  });
});
