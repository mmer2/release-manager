import { expect, test, type Page } from "@playwright/test";

const VERSION = "2571";
// Unique to this spec: every spec shares one database.
const DESTINATION = { name: "Lockside", code: "LK" };
const LABEL = `${DESTINATION.name} (${DESTINATION.code})`;
const PLANNED = "Warm the lock cache";
const FORGOTTEN = "Restart the lock proxy";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const status = (page: Page) => page.locator(".release-status");
const row = (page: Page, title: string) =>
  page
    .getByRole("region", { name: "Deployment", exact: true })
    .locator("li", { hasText: title });

async function addStep(page: Page, title: string) {
  await button(page, "Edit runbook").click();
  await page
    .getByRole("region", { name: "Deployment", exact: true })
    .getByRole("button", { name: "Add step" })
    .click();
  const form = page.getByRole("form", { name: "Add step" });
  await form.getByLabel("Title").fill(title);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 3, name: title })).toBeVisible();
}

test("a ready release is locked until it goes back to planning", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password").fill("e2e-admin-password-123");
  await button(page, "Sign in").click();
  await expect(button(page, "Sign out")).toBeVisible();

  await page.goto("/admin/destinations");
  await button(page, "Add destination").click();
  const destination = page.getByRole("form", { name: "Add destination" });
  await destination.getByLabel("Name").fill(DESTINATION.name);
  await destination.getByLabel("Code").fill(DESTINATION.code);
  await destination.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${DESTINATION.name} was added.`)).toBeVisible();

  await page.goto("/releases");
  await button(page, "Create release").click();
  const create = page.getByRole("form", { name: "Create release" });
  await create.getByLabel("Version").fill(VERSION);
  await create.getByRole("checkbox", { name: LABEL }).check();
  await create.getByRole("button", { name: "Create release" }).click();
  await expect(page.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
  await page.getByRole("tab", { name: "Runbook" }).click();
  await addStep(page, PLANNED);

  // Ready: no edit button anywhere, and a line says why.
  await button(page, "Mark ready").click();
  // No components: the flags are asked about first.
  await button(page, "Mark ready").last().click();
  await expect(status(page)).toHaveText("Ready");
  await expect(button(page, "Edit runbook")).toHaveCount(0);
  await expect(
    page.getByText("This release is ready. Move it back to planning to change it."),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { name: "Destinations" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);

  // On the night a step is recorded, and a forgotten one can still be added.
  await page.getByRole("tab", { name: "Runbook" }).click();
  await button(page, `Done: ${PLANNED}`).click();
  await expect(row(page, PLANNED).locator(".step-pill")).toHaveText("Done");
  await expect(status(page)).toHaveText("In progress");
  await addStep(page, FORGOTTEN);
  await expect(row(page, FORGOTTEN).getByRole("button", { name: /^(Edit|Remove|Reorder)/ })).toHaveCount(0);

  // Pausing asks first, keeps what was recorded, and opens the plan again.
  await button(page, "Back to planning").click();
  const pause = page.getByRole("region", { name: "Back to planning" });
  await expect(pause.getByRole("button", { name: "Not yet" })).toBeFocused();
  await pause.getByRole("button", { name: "Back to planning" }).click();
  await expect(page.getByText("Release moved back to planning.")).toBeVisible();
  await expect(status(page)).toHaveText("Planning");
  await expect(row(page, PLANNED).locator(".step-pill")).toHaveText("Done");
  await button(page, "Edit release").click();
  const edit = page.getByRole("form", { name: "Edit release" });
  await edit.getByLabel("Branch").fill("2571-hotfix");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".release-branch")).toHaveText("2571-hotfix");

  // Marked ready again, it carries on where it was.
  await button(page, "Mark ready").click();
  await button(page, "Mark ready").last().click();
  await expect(
    page.getByText("Release marked ready. It's in progress again."),
  ).toBeVisible();
  await expect(status(page)).toHaveText("In progress");
  // Other specs may leave steps in the shared template, so finish whatever is there.
  const done = page.getByRole("button", { name: /^Done: / });
  for (let left = await done.count(); left > 0; left -= 1) {
    await done.first().click();
    await expect(done).toHaveCount(left - 1);
  }
  await button(page, "Mark complete").click();
  await expect(status(page)).toHaveText("Completed");
});
