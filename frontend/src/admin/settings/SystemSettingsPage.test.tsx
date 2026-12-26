import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { formatDay } from "../../app/format";
import type { GitHubSettings, SystemSettings } from "./api";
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
  pr_detection_enabled: false,
  always_check_repos: [],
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

function apiError(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json(
    { error: { code, message, ...(field ? { fields: [{ field, message }] } : {}) } },
    { status },
  );
}

type Email = SystemSettings["email"];

const resendEmail: Email = {
  provider: "resend",
  email_from: "Release Manager <releases@example.com>",
  resend_api_key: { set: true, readable: true },
  ses_access_key_id: null,
  ses_secret_access_key: { set: false, readable: true },
  ses_region: null,
  configured: true,
  regions: ["us-east-1", "eu-west-1", "ap-southeast-2"],
};

const offEmail: Email = {
  ...resendEmail,
  provider: "off",
  email_from: null,
  resend_api_key: { set: false, readable: true },
  configured: false,
};

const configured: SystemSettings = {
  app_url: "https://releases.example.com",
  email: resendEmail,
  release_emails: [],
  row_version: 1,
  test_recipient: "sam@example.com",
  github: noToken,
};

const nothingSaved: SystemSettings = {
  ...configured,
  app_url: null,
  email: offEmail,
};

function serve(body: object) {
  server.use(http.get("/api/v1/system-settings", () => HttpResponse.json(body)));
}

function appUrl() {
  return screen.getByRole("region", { name: "App URL" });
}

function email() {
  return screen.getByRole("region", { name: "Email" });
}

async function loaded(body: SystemSettings = configured) {
  serve(body);
  renderWithProviders(<SystemSettingsPage />);
  await screen.findByRole("region", { name: "Email" });
}

describe("SystemSettingsPage: App URL", () => {
  it("shows the address and changes it", async () => {
    await loaded();
    const sent: unknown[] = [];
    server.use(
      http.patch("/api/v1/system-settings/app-url", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({
          ...configured,
          app_url: "https://rm.example.com",
          row_version: 2,
        });
      }),
    );
    expect(appUrl()).toHaveTextContent("https://releases.example.com");
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Change" }));
    const field = within(appUrl()).getByLabelText("App URL");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("https://releases.example.com");
    await userEvent.clear(field);
    await userEvent.type(field, "https://rm.example.com/");
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("App URL saved.")).toBeInTheDocument();
    expect(sent).toEqual([{ app_url: "https://rm.example.com/", row_version: 1 }]);
    expect(within(appUrl()).getByRole("button", { name: "Change" })).toHaveFocus();
  });

  it("says when no address is set", async () => {
    await loaded(nothingSaved);
    expect(appUrl()).toHaveTextContent("Not set. No emails are sent until it is.");
    expect(within(appUrl()).getByRole("button", { name: "Set address" })).toBeVisible();
  });

  it("shows the server's reason under the field", async () => {
    await loaded();
    server.use(
      http.patch("/api/v1/system-settings/app-url", () =>
        apiError(
          422,
          "validation_error",
          "Enter an address starting with https://.",
          "app_url",
        ),
      ),
    );
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Change" }));
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Save" }));
    const field = within(appUrl()).getByLabelText("App URL");
    expect(
      await within(appUrl()).findByText("Enter an address starting with https://."),
    ).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveFocus();
  });
});

describe("SystemSettingsPage: Email", () => {
  it("shows saved Resend settings without the key", async () => {
    await loaded();
    expect(within(email()).getByRole("radio", { name: "Resend" })).toBeChecked();
    expect(within(email()).getByLabelText("From")).toHaveValue(
      "Release Manager <releases@example.com>",
    );
    expect(
      within(email()).getByRole("button", { name: "Replace API key" }),
    ).toBeVisible();
    expect(within(email()).queryByLabelText("API key")).toBeNull();
  });

  it("offers no server environment choice", async () => {
    await loaded();
    expect(
      within(email())
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["off", "resend", "ses"]);
  });

  it("shows AWS SES fields when chosen, and hides Resend's", async () => {
    await loaded();
    await userEvent.click(within(email()).getByRole("radio", { name: "AWS SES" }));
    expect(within(email()).getByLabelText("Access key ID")).toBeVisible();
    const secret = within(email()).getByLabelText("Secret access key");
    expect(secret).toHaveAttribute("type", "password");
    expect(secret).toHaveValue("");
    expect(within(email()).getByRole("combobox", { name: "Region" })).toBeVisible();
    expect(within(email()).queryByRole("button", { name: "Replace API key" })).toBeNull();
  });

  it("saves with an untouched key left as it is", async () => {
    await loaded();
    const sent: unknown[] = [];
    server.use(
      http.put("/api/v1/system-settings/email", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...configured, row_version: 2 });
      }),
    );
    const from = within(email()).getByLabelText("From");
    await userEvent.clear(from);
    await userEvent.type(from, "RM <rm@example.com>");
    await userEvent.click(
      within(email()).getByRole("button", { name: "Save email settings" }),
    );
    expect(
      await screen.findByText("Email settings saved. Send a test email to check them."),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        provider: "resend",
        email_from: "RM <rm@example.com>",
        resend_api_key: null,
        ses_access_key_id: null,
        ses_secret_access_key: null,
        ses_region: null,
        row_version: 1,
      },
    ]);
  });

  it("replaces a key in a password field, and can keep the saved one", async () => {
    await loaded();
    await userEvent.click(
      within(email()).getByRole("button", { name: "Replace API key" }),
    );
    const key = within(email()).getByLabelText("API key");
    expect(key).toHaveFocus();
    expect(key).toHaveAttribute("type", "password");
    expect(key).toHaveValue("");
    await userEvent.click(
      within(email()).getByRole("button", { name: "Keep the saved one" }),
    );
    expect(within(email()).queryByLabelText("API key")).toBeNull();
    expect(
      within(email()).getByRole("button", { name: "Replace API key" }),
    ).toHaveFocus();
  });

  it("asks again for a key that can't be read", async () => {
    await loaded({
      ...configured,
      email: {
        ...resendEmail,
        resend_api_key: { set: true, readable: false },
        configured: false,
      },
    });
    expect(email()).toHaveTextContent("The API key can't be read. Enter it again.");
    expect(within(email()).getByLabelText("API key")).toHaveValue("");
  });

  it("shows the server's reason under its field", async () => {
    await loaded();
    server.use(
      http.put("/api/v1/system-settings/email", () =>
        apiError(422, "validation_error", "Enter the sender address.", "email_from"),
      ),
    );
    await userEvent.clear(within(email()).getByLabelText("From"));
    await userEvent.click(
      within(email()).getByRole("button", { name: "Save email settings" }),
    );
    expect(
      await within(email()).findByText("Enter the sender address."),
    ).toBeInTheDocument();
    expect(within(email()).getByLabelText("From")).toHaveFocus();
  });

  it("has nothing to save while Off is saved", async () => {
    await loaded(nothingSaved);
    expect(within(email()).getByRole("radio", { name: "Off" })).toBeChecked();
    expect(within(email()).queryByLabelText("From")).toBeNull();
    expect(
      within(email()).queryByRole("button", { name: "Save email settings" }),
    ).toBeNull();
  });
});

describe("SystemSettingsPage: test email", () => {
  it("sends a test email to the Administrator", async () => {
    await loaded();
    let calls = 0;
    server.use(
      http.post("/api/v1/system-settings/test-email", () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    expect(email()).toHaveTextContent("Sends a test email to sam@example.com.");
    await userEvent.click(
      within(email()).getByRole("button", { name: "Send test email" }),
    );
    expect(
      await screen.findByText("Test email sent to sam@example.com."),
    ).toBeInTheDocument();
    expect(calls).toBe(1);
  });

  it("shows why a test email failed", async () => {
    await loaded();
    server.use(
      http.post("/api/v1/system-settings/test-email", () =>
        apiError(
          502,
          "email_failed",
          "The email could not be sent: Resend 403: domain not verified",
        ),
      ),
    );
    await userEvent.click(
      within(email()).getByRole("button", { name: "Send test email" }),
    );
    expect(await within(email()).findByRole("alert")).toHaveTextContent(
      "domain not verified",
    );
  });

  it.each([
    [
      { ...configured, test_recipient: null },
      "Add an email to your account to send a test.",
    ],
    [{ ...configured, app_url: null }, "Set the app URL first."],
    [nothingSaved, "Set the app URL first."],
    [
      { ...configured, email: { ...resendEmail, configured: false } },
      "Choose a provider and save its settings first.",
    ],
  ])("is held with its reason", async (body, reason) => {
    await loaded(body);
    const button = within(email()).getByRole("button", { name: "Send test email" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(reason);
  });

  it("is held while the form has unsaved changes", async () => {
    await loaded();
    await userEvent.type(within(email()).getByLabelText("From"), "x");
    const button = within(email()).getByRole("button", { name: "Send test email" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Save your changes first.");
  });
});

function github() {
  return screen.getByRole("region", { name: "GitHub" });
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
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(
      await within(section).findByText("Input should be greater than or equal to 1"),
    ).toBeVisible();
    expect(minutes).toHaveFocus();

    await userEvent.clear(minutes);
    await userEvent.type(minutes, "5");
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub settings saved.");
    expect(sent).toEqual([
      { recheck_minutes: 0, row_version: 1 },
      { recheck_minutes: 5, row_version: 1 },
    ]);
  });

  it("edits detection and the Always check list, saving everything with one Save", async () => {
    serve({
      ...configured,
      github: {
        ...withToken,
        always_check_repos: ["example-org/secrets", "example-org/docs"],
      },
    });
    const sent: unknown[] = [];
    server.use(
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...withToken, row_version: 3 });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    const toggle = within(section).getByRole("checkbox", {
      name: "Automated PR detection",
    });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      "Find each release's PRs in the GitHub repositories of its components.",
    );
    expect(section).toHaveTextContent(
      "Repositories every release looks in, as well as its components'.",
    );
    await userEvent.click(toggle);

    // Removing the first row moves focus to the next row's Remove.
    await userEvent.click(
      within(section).getByRole("button", { name: "Remove example-org/secrets" }),
    );
    expect(
      within(section).getByRole("button", { name: "Remove example-org/docs" }),
    ).toHaveFocus();
    // Removing the last one leaves the Add field focused.
    await userEvent.click(
      within(section).getByRole("button", { name: "Remove example-org/docs" }),
    );
    const add = within(section).getByRole("textbox", { name: "Add repository" });
    expect(add).toHaveFocus();

    await userEvent.type(add, "example-org/example-repo{Enter}");
    expect(sent).toEqual([]);
    expect(
      within(section).getByRole("button", { name: "Remove example-org/example-repo" }),
    ).toBeVisible();
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub settings saved.");
    expect(sent).toEqual([
      {
        pr_detection_enabled: true,
        always_check_repos: ["example-org/example-repo"],
        row_version: 2,
      },
    ]);
  });

  it("shows a refused repository under the list", async () => {
    serve({ ...configured, github: withToken });
    server.use(
      http.patch("/api/v1/system-settings/github", () =>
        apiError(
          422,
          "validation_error",
          "Enter a GitHub repository, like example-org/example-repo.",
          "always_check_repos",
        ),
      ),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    const add = within(section).getByRole("textbox", { name: "Add repository" });
    await userEvent.type(add, "nonsense{Enter}");
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(
      await within(section).findByText(
        "Enter a GitHub repository, like example-org/example-repo.",
      ),
    ).toBeVisible();
    expect(add).toHaveFocus();
    expect(add).toHaveAccessibleDescription(/Enter a GitHub repository/);
  });

  it("keeps one filled button in the panel while the token form is open", async () => {
    serve(configured);
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    const filled = within(section)
      .getAllByRole("button")
      .filter((b) => b.classList.contains("btn-primary"));
    expect(filled.map((b) => b.getAttribute("aria-label"))).toEqual(["Save token"]);
  });

  it("keeps detection controls usable without a token and says when detection starts", async () => {
    serve(configured);
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    const toggle = within(section).getByRole("checkbox", {
      name: "Automated PR detection",
    });
    expect(toggle).toBeEnabled();
    expect(toggle).toHaveAccessibleDescription(
      /Detection starts once a GitHub token is set\./,
    );
    expect(
      within(section).getByRole("textbox", { name: "Add repository" }),
    ).toBeEnabled();
    expect(within(section).getByRole("button", { name: "Add" })).toBeEnabled();
  });

  it("can turn detection off after the token was removed", async () => {
    serve({ ...configured, github: { ...noToken, pr_detection_enabled: true } });
    const sent: unknown[] = [];
    server.use(
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...noToken, row_version: 2 });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(
      within(section).getByRole("checkbox", { name: "Automated PR detection" }),
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub settings saved.");
    expect(sent).toEqual([{ pr_detection_enabled: false, row_version: 1 }]);
  });

  it("never saves a draft over GitHub settings someone else changed", async () => {
    serve({ ...configured, github: withToken });
    const sent: { row_version: number }[] = [];
    server.use(
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        sent.push((await request.json()) as { row_version: number });
        // Another admin saved a new interval first; the next read brings it.
        serve({
          ...configured,
          github: { ...withToken, recheck_minutes: 9, row_version: 3 },
        });
        return apiError(
          409,
          "stale_row_version",
          "Someone else changed this. Reload and try again.",
        );
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(
      within(section).getByRole("checkbox", { name: "Automated PR detection" }),
    );
    const save = within(section).getByRole("button", { name: "Save GitHub settings" });
    await userEvent.click(save);
    expect(await within(section).findByText(/Someone else changed this/)).toBeVisible();
    // The refetched interval does not leak into the draft, and the retry is still refused.
    await within(section).findByDisplayValue("2");
    await userEvent.click(save);
    await within(section).findByText(/Someone else changed this/);
    expect(sent.map((body) => body.row_version)).toEqual([2, 2]);
  });

  it("shows the repository as the server saved it", async () => {
    serve({ ...configured, github: withToken });
    server.use(
      http.patch("/api/v1/system-settings/github", () =>
        HttpResponse.json({
          ...withToken,
          always_check_repos: ["example-org/example-repo"],
          row_version: 3,
        }),
      ),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.type(
      within(section).getByRole("textbox", { name: "Add repository" }),
      "https://github.com/Example-Org/example-repo{Enter}",
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub settings saved.");
    expect(
      within(section).getByRole("button", { name: "Remove example-org/example-repo" }),
    ).toBeVisible();
    expect(within(section).queryByText(/https:\/\/github\.com/)).toBeNull();
  });

  it("saves GitHub settings with the live version after a token write alone", async () => {
    serve({ ...configured, github: withToken });
    const sent: { row_version: number }[] = [];
    server.use(
      http.post("/api/v1/system-settings/github/test", () => {
        const next = { ...withToken, row_version: 3 };
        serve({ ...configured, github: next });
        return HttpResponse.json(next);
      }),
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        sent.push((await request.json()) as { row_version: number });
        return HttpResponse.json({
          ...withToken,
          pr_detection_enabled: true,
          row_version: 4,
        });
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(within(section).getByRole("button", { name: "Test" }));
    await screen.findByText(/GitHub reads this token as/);
    await userEvent.click(
      within(section).getByRole("checkbox", { name: "Automated PR detection" }),
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save GitHub settings" }),
    );
    expect(await screen.findByText("GitHub settings saved.")).toBeVisible();
    expect(sent.map((body) => body.row_version)).toEqual([3]);
  });

  it("refuses a draft when another admin changed only the Always check list", async () => {
    serve({ ...configured, github: withToken });
    const sent: { row_version: number }[] = [];
    server.use(
      http.patch("/api/v1/system-settings/github", async ({ request }) => {
        sent.push((await request.json()) as { row_version: number });
        serve({
          ...configured,
          github: {
            ...withToken,
            always_check_repos: ["example-org/docs"],
            row_version: 3,
          },
        });
        return apiError(
          409,
          "stale_row_version",
          "Someone else changed this. Reload and try again.",
        );
      }),
    );
    renderWithProviders(<SystemSettingsPage />);
    const section = await screen.findByRole("region", { name: "GitHub" });
    await userEvent.click(
      within(section).getByRole("checkbox", { name: "Automated PR detection" }),
    );
    const save = within(section).getByRole("button", { name: "Save GitHub settings" });
    await userEvent.click(save);
    expect(await within(section).findByText(/Someone else changed this/)).toBeVisible();
    await userEvent.click(save);
    await within(section).findByText(/Someone else changed this/);
    expect(sent.map((body) => body.row_version)).toEqual([2, 2]);
  });
});

describe("SystemSettingsPage: email draft against the saved settings", () => {
  it("never saves a draft over email settings someone else changed", async () => {
    await loaded();
    const sent: { row_version: number }[] = [];
    server.use(
      http.put("/api/v1/system-settings/email", async ({ request }) => {
        sent.push((await request.json()) as { row_version: number });
        // Someone else saved a new From first; the next read brings it.
        serve({
          ...configured,
          email: { ...resendEmail, email_from: "Other <other@example.com>" },
          row_version: 2,
        });
        return apiError(
          409,
          "stale_row_version",
          "Someone else changed this. Reload and try again.",
        );
      }),
    );
    const from = within(email()).getByLabelText("From");
    await userEvent.clear(from);
    await userEvent.type(from, "RM <rm@example.com>");
    const save = within(email()).getByRole("button", { name: "Save email settings" });
    await userEvent.click(save);
    expect(await within(email()).findByRole("alert")).toHaveTextContent(
      "Someone else changed this",
    );
    await userEvent.click(save);
    await screen.findAllByRole("alert");
    expect(sent.map((body) => body.row_version)).toEqual([1, 1]);
  });

  it("saves email after the app URL on the same page", async () => {
    await loaded();
    const sent: { row_version: number }[] = [];
    server.use(
      http.patch("/api/v1/system-settings/app-url", () => {
        const next = { ...configured, app_url: "https://b.example.com", row_version: 2 };
        serve(next);
        return HttpResponse.json(next);
      }),
      http.put("/api/v1/system-settings/email", async ({ request }) => {
        sent.push((await request.json()) as { row_version: number });
        return HttpResponse.json({ ...configured, row_version: 3 });
      }),
    );
    const from = within(email()).getByLabelText("From");
    await userEvent.clear(from);
    await userEvent.type(from, "RM <rm@example.com>");
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Change" }));
    const url = within(appUrl()).getByLabelText("App URL");
    await userEvent.clear(url);
    await userEvent.type(url, "https://b.example.com");
    await userEvent.click(within(appUrl()).getByRole("button", { name: "Save" }));
    await screen.findByText("App URL saved.");
    await userEvent.click(
      within(email()).getByRole("button", { name: "Save email settings" }),
    );
    await screen.findByText("Email settings saved. Send a test email to check them.");
    expect(sent.map((body) => body.row_version)).toEqual([2]);
  });

  it("puts focus on Off after turning email off", async () => {
    await loaded();
    server.use(
      http.put("/api/v1/system-settings/email", () =>
        HttpResponse.json({ ...configured, email: offEmail, row_version: 2 }),
      ),
    );
    await userEvent.click(within(email()).getByRole("radio", { name: "Off" }));
    await userEvent.click(
      within(email()).getByRole("button", { name: "Save email settings" }),
    );
    await screen.findByText("Email turned off.");
    expect(within(email()).getByRole("radio", { name: "Off" })).toHaveFocus();
  });

  it("puts focus on Off after cancelling back to it", async () => {
    await loaded(nothingSaved);
    await userEvent.click(within(email()).getByRole("radio", { name: "Resend" }));
    await userEvent.click(within(email()).getByRole("button", { name: "Cancel" }));
    expect(within(email()).getByRole("radio", { name: "Off" })).toHaveFocus();
  });
});
