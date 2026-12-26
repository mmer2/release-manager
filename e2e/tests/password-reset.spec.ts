import { expect, test } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };

test("forgot password: the request is confirmed without saying whether the account exists", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByText(
      "If an account uses that email, we've sent a link. It expires in 30 minutes.",
    ),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("reset password: a link the server does not know shows the expired state", async ({
  page,
}) => {
  await page.goto("/reset-password#token=not-a-real-token");
  await expect(
    page.getByText("This reset link has expired or already been used."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Send a new link" }),
  ).toHaveAttribute("href", "/forgot-password");
});

test("system settings: an Administrator sees that email is off", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  // Home lists the same page, so stay inside the Admin menu.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Admin", exact: true }).click();
  await nav.getByRole("link", { name: "System settings" }).click();
  await expect(
    page.getByRole("heading", { name: "System settings" }),
  ).toBeVisible();
  await expect(
    page.getByText("Not set. No emails are sent until it is."),
  ).toBeVisible();
  const email = page.getByRole("region", { name: "Email", exact: true });
  await expect(email.getByRole("radio", { name: "Off" })).toBeChecked();
  // The seeded Administrator has no email, so there is nowhere to send a test.
  await expect(
    email.getByRole("button", { name: "Send test email" }),
  ).toBeDisabled();
  await expect(
    email.getByText("Add an email to your account to send a test."),
  ).toBeVisible();
});
