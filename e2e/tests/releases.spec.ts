import { expect, test, type Browser, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TEMP_PASSWORD = "temporary-pass-4567";
const NEW_PASSWORD = "contrib1-brand-new-pass-89";
const VERSION = "2523";

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function addComponent(page: Page, name: string, team = "") {
  await page.getByRole("button", { name: "Add component" }).click();
  const form = page.getByRole("form", { name: "Add component" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Deployment method").selectOption({ label: "Bamboo" });
  if (team) {
    await form.getByLabel("Team", { exact: true }).selectOption({ label: "New team…" });
    await form.getByLabel("New team name").fill(team);
  }
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${name} was added.` })).toBeVisible();
}

// Sections show content only until their Edit button is pressed.
async function startEditing(page: Page, noun: "components" | "destinations" | "PRs") {
  await page.getByRole("button", { name: `Edit ${noun}`, exact: true }).click();
}

// Adds through the release page's own form and waits for the entry to render.
async function addToRelease(page: Page, name: string) {
  await startEditing(page, "components");
  const form = page.getByRole("form", { name: "Add component" });
  await form.getByLabel("Component").selectOption({ label: name });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: name })).toBeVisible();
}

async function newSession(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test("releases: admin and contributor build a release, cancel and reopen it; history reads correctly", async ({
  browser,
}) => {
  const admin = await newSession(browser);
  const contrib = await newSession(browser);
  const ap = admin.page;
  const cp = contrib.page;

  try {
    // 1. Admin creates two components and a Contributor with an email.
    await signIn(ap, ADMIN.username, ADMIN.password);
    await expect(ap.getByRole("button", { name: "Sign out" })).toBeVisible();
    await ap.goto("/admin/components");
    await addComponent(ap, "Email Service");
    await addComponent(ap, "Report Mailer", "Messaging");

    await ap.goto("/admin/users");
    await ap.getByRole("button", { name: "Create user" }).click();
    const userForm = ap.getByRole("form", { name: "Create user" });
    await userForm.getByLabel("Username").fill("contrib1");
    await userForm.getByLabel("Display name").fill("Contributor One");
    await userForm.getByLabel("Email").fill("contrib.one@example.com");
    await userForm.getByLabel("Role").selectOption({ label: "Contributor" });
    await userForm.getByLabel("Temporary password").fill(TEMP_PASSWORD);
    await userForm.getByRole("button", { name: "Create user" }).click();
    await expect(ap.getByRole("row", { name: /contrib1/ })).toBeVisible();

    // 2. Admin creates release 2523 and adds a PR.
    await ap.goto("/releases");
    await ap.getByRole("button", { name: "Create release" }).click();
    const createForm = ap.getByRole("form", { name: "Create release" });
    await createForm.getByLabel("Version").fill(VERSION);
    await createForm.getByRole("textbox", { name: "Summary" }).fill("Email reminders and the weekly report mailer.");
    await createForm.getByRole("button", { name: "Create release" }).click();
    await expect(ap).toHaveURL(new RegExp(`/releases/${VERSION}$`));
    await expect(ap.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();

    // The branch defaults to the version and can be changed from Edit release.
    await expect(ap.locator(".release-branch")).toHaveText(VERSION);
    await ap.getByRole("button", { name: "Edit release" }).click();
    const editForm = ap.getByRole("form", { name: "Edit release" });
    await editForm.getByLabel("Branch").fill("release/2523-hotfix");
    await editForm.getByRole("button", { name: "Save" }).click();
    await expect(ap.locator(".release-branch")).toHaveText("release/2523-hotfix");

    // A PR link copied from any GitHub page of the PR is stored as the PR itself.
    await startEditing(ap, "PRs");
    await ap.getByRole("button", { name: "Add PR" }).click();
    const prForm = ap.getByRole("form", { name: "Add PR" });
    await prForm.getByLabel("Pull request link").fill("https://github.com/example-org/core/pull/1/files");
    await prForm.getByRole("button", { name: "Add PR" }).click();
    await expect(ap.getByRole("link", { name: "core #1" })).toHaveAttribute(
      "href",
      "https://github.com/example-org/core/pull/1",
    );

    // 3. Contributor signs in (forced password change) and adds Email Service.
    await signIn(cp, "contrib1", TEMP_PASSWORD);
    await expect(cp.getByRole("heading", { name: "Change password" })).toBeVisible();
    await cp.getByLabel("Current password").fill(TEMP_PASSWORD);
    await cp.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await cp.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await cp.getByRole("button", { name: "Change password" }).click();
    await cp
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Releases" })
      .click();
    await cp.getByRole("link", { name: VERSION }).click();
    await expect(cp.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
    await addToRelease(cp, "Email Service");

    // 4. Admin adds Report Mailer; the Contributor can remove only their own entry.
    await ap.reload();
    await addToRelease(ap, "Report Mailer");
    await cp.reload();
    await expect(cp.getByRole("listitem").filter({ hasText: "Report Mailer" })).toBeVisible();
    await expect(cp.getByRole("listitem").filter({ hasText: "Report Mailer" })).toContainText("Messaging · Added by");
    await startEditing(cp, "components");
    await expect(cp.getByRole("button", { name: "Remove Email Service" })).toBeVisible();
    await expect(cp.getByRole("button", { name: "Remove Report Mailer" })).toHaveCount(0);

    // 5. Admin cancels; the page turns read-only for everyone.
    await ap.getByRole("button", { name: "Cancel release" }).click();
    const cancelForm = ap.getByRole("form", { name: "Cancel release" });
    await cancelForm.getByLabel("Reason").fill("Moved to next sprint");
    await cancelForm.getByRole("button", { name: "Cancel release" }).click();
    await expect(ap.getByRole("status").filter({ hasText: "Release cancelled." })).toBeVisible();
    await expect(ap.getByText("Cancelled: Moved to next sprint")).toBeVisible();
    await expect(ap.getByRole("button", { name: "Edit release" })).toHaveCount(0);
    await expect(ap.getByRole("button", { name: "Cancel release" })).toHaveCount(0);
    await expect(ap.getByRole("button", { name: "Edit PRs" })).toHaveCount(0);
    await expect(ap.getByRole("form", { name: "Add component" })).toHaveCount(0);

    await cp.reload();
    await expect(cp.getByText("Cancelled: Moved to next sprint")).toBeVisible();
    await expect(cp.getByRole("form", { name: "Add component" })).toHaveCount(0);
    await expect(cp.getByRole("button", { name: "Remove Email Service" })).toHaveCount(0);

    // 6. Admin reopens; the release is back in Planning.
    await ap.getByRole("button", { name: "Reopen release" }).click();
    const reopenForm = ap.getByRole("form", { name: "Reopen release" });
    await reopenForm.getByLabel("Reason").fill("Back in scope");
    await reopenForm.getByRole("button", { name: "Reopen release" }).click();
    await expect(ap.getByRole("status").filter({ hasText: "Release reopened." })).toBeVisible();
    await expect(ap.locator(".release-status")).toHaveText("Planning");

    // 7. History records the cancellation and the component add.
    await ap.getByRole("tab", { name: "History" }).click();
    const history = ap.getByRole("region", { name: "Release history" });
    await expect(
      history.getByText(`Release ${VERSION} cancelled: Moved to next sprint`),
    ).toBeVisible();
    await expect(history.getByText(`Email Service added to release ${VERSION}`)).toBeVisible();
  } finally {
    await admin.context.close();
    await contrib.context.close();
  }
});
