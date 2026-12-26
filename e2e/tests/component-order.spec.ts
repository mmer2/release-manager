import { expect, test, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
// Unique to this spec: every spec shares one database.
const DESTINATION = { name: "Orderland", code: "OL" };
const ALPHA = "Order Alpha";
const BRAVO = "Order Bravo";
const CHARLIE = "Order Charlie";
const FIRST = "2540";
const SECOND = "2541";

async function addComponent(page: Page, name: string, order: string) {
  await page.getByRole("button", { name: "Add component" }).click();
  const form = page.getByRole("form", { name: "Add component" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Deployment method").selectOption({ label: "Bamboo" });
  await form.getByLabel("Deployment order").fill(order);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${name} was added.` })).toBeVisible();
}

const orderCell = (page: Page, name: string) =>
  page.getByRole("row", { name: new RegExp(name) }).getByRole("cell").nth(2);

async function changeOrder(page: Page, name: string, order: string) {
  await page.getByRole("row", { name: new RegExp(name) }).getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("form", { name: `Edit ${name}` });
  await form.getByLabel("Deployment order").fill(order);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(orderCell(page, name)).toHaveText(order || "Not set");
}

async function createRelease(page: Page, version: string, components: string[]) {
  await page.goto("/releases");
  await page.getByRole("button", { name: "Create release" }).click();
  const form = page.getByRole("form", { name: "Create release" });
  await form.getByLabel("Version").fill(version);
  await form.getByRole("checkbox", { name: `${DESTINATION.name} (${DESTINATION.code})` }).check();
  for (const name of components) {
    await form.getByRole("combobox", { name: "Component" }).selectOption({ label: name });
    await form.getByRole("button", { name: "Add", exact: true }).click();
  }
  await form.getByRole("button", { name: "Create release" }).click();
  await expect(page.getByRole("heading", { name: version, level: 1 })).toBeVisible();
}

async function expectDeploySteps(page: Page, version: string, components: string[]) {
  await page.goto(`/releases/${version}?tab=runbook`);
  await expect(
    page.getByRole("region", { name: "Deployment", exact: true }).getByRole("heading", { level: 3 }),
  ).toHaveText(components.map((name) => `Deploy ${name}`));
}

test("component order: new releases follow it and existing ones keep theirs", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  await page.goto("/admin/destinations");
  await page.getByRole("button", { name: "Add destination" }).click();
  const destination = page.getByRole("form", { name: "Add destination" });
  await destination.getByLabel("Name").fill(DESTINATION.name);
  await destination.getByLabel("Code").fill(DESTINATION.code);
  await destination.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(DESTINATION.name) })).toBeVisible();

  await page.goto("/admin/components");
  await addComponent(page, ALPHA, "3");
  await addComponent(page, BRAVO, "1");
  await addComponent(page, CHARLIE, "2");
  await expect(orderCell(page, ALPHA)).toHaveText("3");

  // 1. A new release follows the order, not the alphabet.
  await createRelease(page, FIRST, [ALPHA, BRAVO]);
  await expectDeploySteps(page, FIRST, [BRAVO, ALPHA]);

  // 2. The order changes; the existing release keeps the one it started with.
  await page.goto("/admin/components");
  await changeOrder(page, ALPHA, "1");
  await changeOrder(page, BRAVO, "3");
  await expectDeploySteps(page, FIRST, [BRAVO, ALPHA]);

  // 3. A component added to it now still slots into that first order.
  await page.goto(`/releases/${FIRST}`);
  await page.getByRole("button", { name: "Edit components", exact: true }).click();
  const add = page.getByRole("form", { name: "Add component" });
  await add.getByLabel("Component").selectOption({ label: CHARLIE });
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: CHARLIE })).toBeVisible();
  await expectDeploySteps(page, FIRST, [BRAVO, CHARLIE, ALPHA]);

  // 4. A release created now gets the new order.
  await createRelease(page, SECOND, [ALPHA, BRAVO, CHARLIE]);
  await expectDeploySteps(page, SECOND, [ALPHA, CHARLIE, BRAVO]);

  // 5. History says what changed.
  await page.goto("/admin/audit");
  await expect(page.getByText(`${ALPHA}'s deployment order changed: 3 → 1`)).toBeVisible();
});
