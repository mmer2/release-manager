import { expect, test, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TEMP_PASSWORD = "temporary-pass-4567";
const NEW_PASSWORD = "ops1-brand-new-pass-89";

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("foundation: admin creates a user who changes password and is limited by role", async ({
  page,
}) => {
  // 1. Admin signs in.
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  // 2. Admin creates ops1 (Release Admin) with a temporary password.
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Create user" }).click();
  const form = page.getByRole("form", { name: "Create user" });
  await form.getByLabel("Username").fill("ops1");
  await form.getByLabel("Display name").fill("Ops One");
  await form.getByLabel("Email").fill("ops.one@example.com");
  await form.getByLabel("Role").selectOption({ label: "Release Admin" });
  await form.getByLabel("Temporary password").fill(TEMP_PASSWORD);
  await form.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByText("ops1").first()).toBeVisible();

  // 3. Audit page shows the event.
  await page.goto("/admin/audit");
  await expect(page.getByText("user.created").first()).toBeVisible();

  // 4. Sign out.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  // 5. ops1 signs in, is sent to change password, and sets a new one.
  await signIn(page, "ops1", TEMP_PASSWORD);
  await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();
  await page.getByLabel("Current password").fill(TEMP_PASSWORD);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();

  // 6. Lands on Home showing Release Admin.
  await expect(page.getByRole("main").getByText("Release Admin")).toBeVisible();

  // 7. Admin-only pages are not offered: no Users or Audit log link.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Users" })).toHaveCount(0);
  // A Release Admin edits the runbook template, so that is all the Admin menu offers.
  await nav.getByRole("button", { name: "Admin" }).click();
  await expect(nav.getByRole("link", { name: "Runbook template" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Components" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 8. Direct navigation to admin pages is refused (also proves SPA fallback on deep links).
  await page.goto("/admin/users");
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
  await page.goto("/admin/audit");
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
});
