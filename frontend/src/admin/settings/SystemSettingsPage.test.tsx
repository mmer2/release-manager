import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { formatDay } from "../../app/format";
import type { GitHubSettings } from "./api";
import { renderWithProviders } from "../../test/render";
import { server } from "../../test/server";
import { SystemSettingsPage } from "./SystemSettingsPage";

const noToken: GitHubSettings = {
  token_set: false,
  token_unreadable: false,
  token_login: null,
  token_set_by: null,
  token_set_at: null,
  token_failed_at: null,
  recheck_minutes: 2,
  row_version: 1,
};

const withToken: GitHubSettings = {
  ...noToken,
  token_set: true,
  token_login: "sam-okafor",
  token_set_by: { id: "u1", display_name: "Sam Okafor" },
  token_set_at: "2026-12-18T09:00:00Z",
  row_version: 2,
};

// Dates read in the runner's locale and year, as the page shows them ("18 Dec" or "Dec 18").
const SET_LINE = `Set by Sam Okafor on ${formatDay("2026-12-18T09:00:00Z")} · reads as sam-okafor`;
const FAILED_LINE = `The GitHub token stopped working on ${formatDay("2026-12-18T10:00:00Z")}. Enter a new one.`;

function emailSettings(configured: boolean, from: string | null) {
  return {
    provider: configured ? "resend" : "off",
    provider_source: "environment",
    email_from: { value: from, source: from ? "environment" : "unset" },
    resend_api_key: {
      set: configured,
      readable: true,
      source: configured ? "environment" : "unset",
    },
    ses_access_key_id: null,
    ses_secret_access_key: { set: false, readable: true, source: "unset" },
    ses_region: null,
    configured,
    regions: ["us-east-1", "eu-west-1"],
  };
}

const configured = {
  app_url: { value: "https://releases.example.com", source: "environment" },
  email: emailSettings(true, "Release Manager <releases@example.com>"),
  row_version: 1,
  test_recipient: "sam@example.com",
  github: noToken,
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
      app_url: { value: null, source: "unset" },
      email: emailSettings(false, null),
      row_version: 1,
      test_recipient: null,
      github: noToken,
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

function github() {
  return screen.getByRole("region", { name: "GitHub" });
}

function apiError(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json(
    { error: { code, message, ...(field ? { fields: [{ field, message }] } : {}) } },
    { status },
  );
}

describe("SystemSettingsPage: GitHub", () => {
  it("shows a set token", async () => {
    serve({ ...configured, github: withToken });
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    expect(section).toHaveTextContent(SET_LINE);
    for (const name of ["Test", "Replace", "Remove"]) {
      expect(within(section).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(section).queryByLabelText("Token")).toBeNull();
    expect(
      within(section).getByRole("spinbutton", { name: "Re-check PRs every" }),
    ).toHaveValue(2);
  });

  it("sets up a token", async () => {
    serve(configured);
    const sent: unknown[] = [];
    server.use(
      http.put("/api/v1/system-settings/github/token", async ({ request }) => {
        const body = (await request.json()) as { token: string };
        sent.push(body);
        if (body.token === "bad") {
          return apiError(
            422,
            "token_invalid",
            "GitHub didn't accept this token.",
            "token",
          );
        }
        serve({ ...configured, github: withToken });
        return HttpResponse.json(withToken);
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    expect(section).toHaveTextContent(
      "Not set up. PRs show no merge status until a token is added.",
    );
    const field = within(section).getByLabelText("Token");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAccessibleDescription(
      "A fine-grained token with read-only access to Pull requests on the repos your releases use.",
    );

    await userEvent.type(field, "bad");
    await userEvent.click(within(section).getByRole("button", { name: "Save token" }));
    expect(
      await within(section).findByText("GitHub didn't accept this token."),
    ).toBeVisible();
    expect(field).toHaveFocus();

    await userEvent.clear(field);
    await userEvent.type(field, "github_pat_example");
    await userEvent.click(within(section).getByRole("button", { name: "Save token" }));
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub token saved.");
    // Each save names the version the page read, so a stale page can't overwrite a newer token.
    expect(sent).toEqual([
      { token: "bad", row_version: 1 },
      { token: "github_pat_example", row_version: 1 },
    ]);
    expect(await within(github()).findByText(SET_LINE)).toBeVisible();
    expect(within(github()).queryByLabelText("Token")).toBeNull();
    // The form is gone, so focus goes to what replaces it, not to the page.
    expect(within(github()).getByRole("button", { name: "Replace" })).toHaveFocus();
  });

  it("shows a token that stopped working", async () => {
    serve({
      ...configured,
      github: { ...withToken, token_failed_at: "2026-12-18T10:00:00Z" },
    });
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    expect(section).toHaveTextContent(FAILED_LINE);
    expect(section).not.toHaveTextContent("Set by");
    expect(within(section).getByLabelText("Token")).toBeInTheDocument();
  });

  it("shows an unreadable token", async () => {
    serve({ ...configured, github: { ...withToken, token_unreadable: true } });
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    expect(section).toHaveTextContent("The GitHub token can't be read. Enter it again.");
    expect(within(section).getByLabelText("Token")).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: "Test" })).toBeNull();
  });

  it("tests the token", async () => {
    serve({ ...configured, github: withToken });
    let fail = false;
    server.use(
      http.post("/api/v1/system-settings/github/test", () =>
        fail
          ? apiError(422, "token_invalid", "GitHub didn't accept this token.")
          : HttpResponse.json(withToken),
      ),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(within(section).getByRole("button", { name: "Test" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "GitHub reads this token as sam-okafor.",
    );
    fail = true;
    // The server records the refusal, so the page re-reads where the token stands.
    serve({
      ...configured,
      github: { ...withToken, token_failed_at: "2026-12-18T10:00:00Z" },
    });
    await userEvent.click(within(section).getByRole("button", { name: "Test" }));
    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "GitHub didn't accept this token.",
    );
    expect(await within(section).findByText(FAILED_LINE)).toBeVisible();
  });

  it("replaces the token, and Cancel goes back", async () => {
    serve({ ...configured, github: withToken });
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(within(section).getByRole("button", { name: "Replace" }));
    expect(within(section).getByLabelText("Token")).toHaveFocus();
    await userEvent.click(within(section).getByRole("button", { name: "Cancel" }));
    expect(within(section).queryByLabelText("Token")).toBeNull();
    expect(within(section).getByRole("button", { name: "Replace" })).toHaveFocus();
  });

  it("removes the token", async () => {
    serve({ ...configured, github: withToken });
    let removed = 0;
    const versions: (string | null)[] = [];
    server.use(
      http.delete("/api/v1/system-settings/github/token", ({ request }) => {
        versions.push(new URL(request.url).searchParams.get("row_version"));
        removed += 1;
        serve(configured);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(within(section).getByRole("button", { name: "Remove" }));
    const confirm = within(section).getByRole("group", {
      name: "Remove the GitHub token",
    });
    expect(confirm).toHaveTextContent(
      "Remove the GitHub token? PRs stop showing merge status.",
    );
    expect(within(confirm).getByRole("button", { name: "Keep" })).toHaveFocus();
    await userEvent.click(within(confirm).getByRole("button", { name: "Keep" }));
    expect(within(section).getByRole("button", { name: "Remove" })).toHaveFocus();

    await userEvent.click(within(section).getByRole("button", { name: "Remove" }));
    await userEvent.click(
      within(
        within(section).getByRole("group", { name: "Remove the GitHub token" }),
      ).getByRole("button", { name: "Remove" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub token removed.");
    expect(removed).toBe(1);
    expect(versions).toEqual(["2"]);
    expect(await within(github()).findByLabelText("Token")).toHaveFocus();
  });

  it("saves the re-check interval", async () => {
    serve(configured);
    const sent: unknown[] = [];
    server.use(
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        const body = (await request.json()) as { recheck_minutes: number };
        sent.push(body);
        if (body.recheck_minutes === 0) {
          return apiError(
            422,
            "validation_error",
            "Input should be greater than or equal to 1",
            "recheck_minutes",
          );
        }
        return HttpResponse.json({ ...noToken, recheck_minutes: 5, row_version: 2 });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    const minutes = within(section).getByRole("spinbutton", {
      name: "Re-check PRs every",
    });
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "0");
    await userEvent.click(within(section).getByRole("button", { name: "Save interval" }));
    expect(
      await within(section).findByText("Input should be greater than or equal to 1"),
    ).toBeVisible();
    expect(minutes).toHaveFocus();

    await userEvent.clear(minutes);
    await userEvent.type(minutes, "5");
    await userEvent.click(within(section).getByRole("button", { name: "Save interval" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Re-check interval saved.",
    );
    expect(sent).toEqual([
      { recheck_minutes: 0, row_version: 1 },
      { recheck_minutes: 5, row_version: 1 },
    ]);
  });
});
