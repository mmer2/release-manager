import { expect, test, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TEMP_PASSWORD = "temporary-pass-4567";
const NEW_PASSWORD = "reader1-brand-new-pass-89";

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("catalogues: admin manages components and destinations, reader is limited", async ({
  page,
}) => {
  // 1. Admin signs in.
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  // 2. Add component API V1 with Bamboo as its deployment method, owned by Payments.
  await page.goto("/admin/components");
  await page.getByRole("button", { name: "Add component" }).click();
  const addForm = page.getByRole("form", { name: "Add component" });
  await addForm.getByLabel("Name").fill("API V1");
  await addForm.getByLabel("Description").fill("Public REST API");
  await addForm.getByLabel("Deployment method").selectOption({ label: "Bamboo" });
  await addForm.getByLabel("GitHub repository").fill("https://github.com/Example-Org/api-v1.git");
  await addForm.getByLabel("Team", { exact: true }).selectOption({ label: "New team…" });
  await addForm.getByLabel("New team name").fill("Payments");
  await addForm.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "API V1 was added." })).toBeVisible();
  const apiRow = page.getByRole("row", { name: /API V1/ });
  await expect(apiRow).toContainText("Bamboo");
  await expect(apiRow).toContainText("Payments");
  // The repository is stored as owner/repo whatever form it was typed in.
  await expect(apiRow).toContainText("Example-Org/api-v1");

  // 2a. A second component makes the search meaningful.
  await page.getByRole("button", { name: "Add component" }).click();
  await addForm.getByLabel("Name").fill("Billing");
  await addForm.getByLabel("Deployment method").selectOption({ label: "Bamboo" });
  await addForm.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Billing/ })).toBeVisible();

  await page.getByLabel("Search components").fill("api");
  await expect(page.getByText("Showing 1 of 2 components")).toBeVisible();
  await expect(page.getByRole("row", { name: /API V1/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Billing/ })).toHaveCount(0);
  await page.getByLabel("Search components").fill("");

  // 3. Add destinations Europe (EU) and Australia (AU).
  await page.goto("/admin/destinations");
  for (const [name, code] of [
    ["Europe", "EU"],
    ["Australia", "AU"],
  ]) {
    await page.getByRole("button", { name: "Add destination" }).click();
    const form = page.getByRole("form", { name: "Add destination" });
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Code").fill(code);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: `${name} was added.` }),
    ).toBeVisible();
  }

  // 4. Destinations are listed alphabetically (no ordering controls): Australia before Europe.
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  const destinationRows = page.getByRole("table", { name: "Destinations" }).getByRole("row");
  await expect(async () => {
    const text = await destinationRows.allInnerTexts();
    const au = text.findIndex((t) => t.includes("Australia"));
    const eu = text.findIndex((t) => t.includes("Europe"));
    expect(au).toBeGreaterThan(-1);
    expect(au).toBeLessThan(eu);
  }).toPass();

  // 5. Archive API V1; it stays listed as Archived.
  await page.goto("/admin/components");
  await page.getByRole("row", { name: /API V1/ }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("group", { name: "Actions for API V1" }).getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("status").filter({ hasText: "API V1 was archived." })).toBeVisible();
  await expect(page.getByRole("row", { name: /API V1/ })).toContainText("Archived");

  // 6. The audit log, filtered to component changes, reads correctly.
  await page.goto("/admin/audit");
  await page.getByLabel("Action").selectOption({ label: "Component changes" });
  await expect(page.getByText("API V1 was archived")).toBeVisible();

  // 7. A Reader sees neither catalogue page.
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Create user" }).click();
  const userForm = page.getByRole("form", { name: "Create user" });
  await userForm.getByLabel("Username").fill("reader1");
  await userForm.getByLabel("Display name").fill("Reader One");
  await userForm.getByLabel("Email").fill("reader.one@example.com");
  await userForm.getByLabel("Role").selectOption({ label: "Reader" });
  await userForm.getByLabel("Temporary password").fill(TEMP_PASSWORD);
  await userForm.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByRole("row", { name: /reader1/ })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  // Navigating while the logout request is in flight aborts it and leaves the admin signed in.
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  await signIn(page, "reader1", TEMP_PASSWORD);
  await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();
  await page.getByLabel("Current password").fill(TEMP_PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Components" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Destinations" })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin/components");
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
});
