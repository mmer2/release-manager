import { expect, test } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const VERSION = "2931";

test("release emails: an Administrator keeps the list, and history says what became of each email", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  await page.goto("/admin/settings");
  const section = page.getByRole("region", { name: "Release emails" });
  await expect(
    section.getByText("Nothing is sent until email is set up."),
  ).toBeVisible();
  await section.getByRole("button", { name: "Add addresses" }).click();
  await section.getByLabel("Addresses").fill("support@example.com");
  await section.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Release emails saved.")).toBeVisible();

  await page.goto("/releases");
  await page.getByRole("button", { name: "Create release" }).click();
  const form = page.getByRole("form", { name: "Create release" });
  await form.getByLabel("Version").fill(VERSION);
  await form.getByRole("button", { name: "Create release" }).click();
  await expect(
    page.getByRole("heading", { name: `Release ${VERSION}`, level: 1 }),
  ).toBeVisible();
  // Nothing is in the release yet, so Mark ready asks once more.
  await page.getByRole("button", { name: "Mark ready" }).click();
  await page.getByRole("button", { name: "Mark ready" }).last().click();
  await expect(page.getByText("Release marked ready.")).toBeVisible();

  // This server has no email provider, so history says so rather than claiming a send.
  await page.goto(`/releases/${VERSION}?tab=history`);
  await expect(
    page.getByText("New release email not sent: email isn't set up"),
  ).toBeVisible();
  await expect(
    page.getByText("Ready email not sent: email isn't set up", { exact: true }),
  ).toBeVisible();

  // Leave the list empty for the other tests.
  await page.goto("/admin/settings");
  await section.getByRole("button", { name: "Change" }).click();
  await section.getByLabel("Addresses").fill("");
  await section.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Release emails turned off.")).toBeVisible();
});
