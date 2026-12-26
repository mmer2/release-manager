import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { SystemSettings } from "./api";
import { renderWithProviders } from "../../test/render";
import { server } from "../../test/server";
import { SystemSettingsPage } from "./SystemSettingsPage";

const URL = "/api/v1/system-settings/release-emails";
const NOT_SET_UP = "Nothing is sent until email is set up.";
const STALE = "The system settings were changed by someone else. Reload and try again.";

const base: SystemSettings = {
  app_url: "https://releases.example.com",
  email: {
    provider: "resend",
    email_from: "Release Manager <releases@example.com>",
    resend_api_key: { set: true, readable: true },
    ses_access_key_id: null,
    ses_secret_access_key: { set: false, readable: true },
    ses_region: null,
    configured: true,
    regions: ["eu-west-1"],
  },
  release_emails: ["sam@example.com", "support@example.com"],
  row_version: 1,
  test_recipient: null,
  github: {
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
  },
};

/** The page over a small server: what it holds, and what it was sent. */
async function load(over: Partial<SystemSettings> = {}) {
  const app = { held: { ...base, ...over }, sent: [] as unknown[] };
  server.use(
    http.get("/api/v1/system-settings", () => HttpResponse.json(app.held)),
    http.put(URL, async ({ request }) => {
      const body = (await request.json()) as { emails: string[]; row_version: number };
      app.sent.push(body);
      if (body.row_version !== app.held.row_version) {
        return HttpResponse.json(
          { error: { code: "stale_row_version", message: STALE } },
          { status: 409 },
        );
      }
      app.held = {
        ...app.held,
        release_emails: body.emails,
        row_version: app.held.row_version + 1,
      };
      return HttpResponse.json(app.held);
    }),
  );
  renderWithProviders(<SystemSettingsPage />);
  const section = within(await screen.findByRole("region", { name: "Release emails" }));
  return { app, section };
}

type Section = Awaited<ReturnType<typeof load>>["section"];

async function edit(section: Section, text: string) {
  await userEvent.click(section.getByRole("button", { name: "Change" }));
  const box = section.getByLabelText("Addresses");
  await userEvent.clear(box);
  if (text) {
    await userEvent.click(box);
    await userEvent.paste(text);
  }
  return box;
}

const save = (section: Section) =>
  userEvent.click(section.getByRole("button", { name: "Save" }));

describe("SystemSettingsPage: Release emails", () => {
  it("lists the addresses", async () => {
    const { section } = await load();
    expect(section.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "sam@example.com",
      "support@example.com",
    ]);
    expect(section.queryByText(NOT_SET_UP)).toBeNull();
  });

  it("says when there are none", async () => {
    const { section } = await load({ release_emails: [] });
    expect(section.getByText("None. No release emails are sent.")).toBeVisible();
    expect(section.getByRole("button", { name: "Add addresses" })).toBeVisible();
  });

  it("says nothing is sent until email is set up", async () => {
    const { section } = await load({ email: { ...base.email, configured: false } });
    expect(section.getByText(NOT_SET_UP)).toBeVisible();
  });

  it("takes lines, commas, semicolons and tabs as separators", async () => {
    const { app, section } = await load();
    await edit(
      section,
      "ann@example.com; bea@example.com,\tcat@example.com\tdan@example.com\r\n\n eve@example.com ",
    );
    await save(section);

    expect(await screen.findByText("Release emails saved.")).toBeInTheDocument();
    expect(app.sent).toEqual([
      {
        emails: [
          "ann@example.com",
          "bea@example.com",
          "cat@example.com",
          "dan@example.com",
          "eve@example.com",
        ],
        row_version: 1,
      },
    ]);
    expect(section.getByText("dan@example.com")).toBeVisible();
    expect(section.getByRole("button", { name: "Change" })).toHaveFocus();
  });

  it("opens with one address per line, and Cancel changes nothing", async () => {
    const { app, section } = await load();
    await userEvent.click(section.getByRole("button", { name: "Change" }));
    const box = section.getByLabelText("Addresses");
    expect(box).toHaveFocus();
    expect(box).toHaveValue("sam@example.com\nsupport@example.com");

    await userEvent.click(section.getByRole("button", { name: "Cancel" }));

    expect(section.getByRole("button", { name: "Change" })).toHaveFocus();
    expect(app.sent).toEqual([]);
  });

  it("says when an empty list turned the emails off", async () => {
    const { app, section } = await load();
    await edit(section, "");
    await save(section);

    expect(await screen.findByText("Release emails turned off.")).toBeInTheDocument();
    expect(app.held.release_emails).toEqual([]);
    expect(section.getByRole("button", { name: "Add addresses" })).toHaveFocus();
  });

  it("shows a refused address under the box and keeps what was typed", async () => {
    const { section } = await load();
    const message = "“support@” isn't an email address.";
    server.use(
      http.put(URL, () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_error",
              message,
              fields: [{ field: "emails", message }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    const box = await edit(section, "support@");
    await save(section);

    expect(await section.findByText(message)).toBeVisible();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveFocus();
    expect(box).toHaveValue("support@");
  });

  it("still saves after another setting was saved while the box was open", async () => {
    const { app, section } = await load({ app_url: null });
    const saved = {
      ...app.held,
      app_url: "https://releases.example.com",
      row_version: 2,
    };
    server.use(
      http.patch("/api/v1/system-settings/app-url", () => {
        app.held = saved;
        return HttpResponse.json(saved);
      }),
    );
    await edit(section, "ann@example.com");
    const appUrl = within(screen.getByRole("region", { name: "App URL" }));
    await userEvent.click(appUrl.getByRole("button", { name: "Set address" }));
    await userEvent.type(
      appUrl.getByLabelText("App URL"),
      "https://releases.example.com",
    );
    await userEvent.click(appUrl.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("App URL saved.")).toBeInTheDocument();

    await save(section);

    expect(await screen.findByText("Release emails saved.")).toBeInTheDocument();
    expect(app.held.release_emails).toEqual(["ann@example.com"]);
  });

  it("never overwrites a list someone else saved after the box was opened", async () => {
    const { app, section } = await load();
    await edit(section, "ann@example.com");
    app.held = { ...app.held, release_emails: ["pat@example.com"], row_version: 2 };

    await save(section);
    expect(await section.findByText(STALE)).toBeVisible();
    // The page has re-read the settings by now; the open box still holds its own version.
    expect(await section.findByText("pat@example.com")).toBeVisible();
    await save(section);

    expect(await section.findByText(STALE)).toBeVisible();
    expect(app.held.release_emails).toEqual(["pat@example.com"]);
  });
});
