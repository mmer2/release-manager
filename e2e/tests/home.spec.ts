import { expect, test, type Page } from "@playwright/test";

const VERSION = "2581";
// Unique to this spec: every spec shares one database.
const TODAY = { name: "Homeward", code: "HW" };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Today where the browser is, as a date field takes it. */
const today = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    const two = (n: number) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  });

test("a planned release shows on Home, and its count leads to it", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password").fill("e2e-admin-password-123");
  await button(page, "Sign in").click();
  await expect(button(page, "Sign out")).toBeVisible();

  await page.goto("/admin/destinations");
  await button(page, "Add destination").click();
  const form = page.getByRole("form", { name: "Add destination" });
  await form.getByLabel("Name").fill(TODAY.name);
  await form.getByLabel("Code").fill(TODAY.code);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${TODAY.name} was added.`)).toBeVisible();

  // Home's Create release opens the form itself.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "Create release" }).click();
  const create = page.getByRole("form", { name: "Create release" });
  await create.getByLabel("Version").fill(VERSION);
  await create.getByRole("checkbox", { name: `${TODAY.name} (${TODAY.code})` }).check();
  await create.getByLabel(`Planned date for ${TODAY.name}`).fill(await today(page));
  await create.getByRole("button", { name: "Create release" }).click();
  await expect(page.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();

  await nav.getByRole("link", { name: "Home" }).click();
  const entry = page
    .getByRole("table", { name: "Release calendar" })
    .getByRole("cell", { name: /^Today/ })
    .getByRole("listitem")
    .filter({ hasText: VERSION });
  await expect(entry).toContainText(TODAY.code);
  await expect(entry).toContainText("Planning");

  // Two weeks back, this week is the last row; one ahead, it is out of view.
  const calendar = page.getByRole("table", { name: "Release calendar" });
  await button(page, "Next week").click();
  await expect(calendar.getByText(/^Today/)).toHaveCount(0);
  await button(page, "Today").click();
  await button(page, "Previous week").click();
  await button(page, "Previous week").click();
  await expect(calendar.getByRole("row").last()).toContainText("Today");

  // Back from a release returns to the weeks it was opened from.
  await entry.getByRole("link", { name: VERSION }).click();
  await expect(page.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
  await page.goBack();
  await expect(calendar.getByRole("row").last()).toContainText("Today");

  await entry.getByRole("link", { name: VERSION }).click();
  await button(page, "Mark ready").click();
  // No components: the flags are asked about first.
  await button(page, "Mark ready").last().click();
  await expect(page.locator(".release-status")).toHaveText("Ready");

  await nav.getByRole("link", { name: "Home" }).click();
  await expect(entry).toContainText("Ready");
  const events = page
    .getByRole("region", { name: "Recent activity" })
    .getByRole("list", { name: "Today" })
    .getByRole("listitem")
    .filter({ hasText: VERSION });
  await expect(events).toHaveCount(2);
  await expect(events.first()).toContainText("Marked ready by");
  await expect(events.last()).toContainText("Created by");
  await page
    .getByRole("list", { name: "Releases by status" })
    .getByRole("link", { name: /ready$/ })
    .click();
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("ready");
  await expect(page.getByRole("rowheader", { name: VERSION })).toBeVisible();
});
