import { expect, test, type Locator, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TAG_TITLE = "Tag release {{release.version}}";

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

function phase(page: Page, name: "Pre-deployment" | "Post-deployment"): Locator {
  return page.getByRole("region", { name });
}

async function addStep(
  page: Page,
  section: "Pre-deployment" | "Post-deployment",
  title: string,
  instructions?: string,
) {
  await phase(page, section)
    .getByRole("button", { name: `Add ${section.toLowerCase()} step` })
    .click();
  const form = page.getByRole("form", { name: "Add step" });
  await form.getByLabel("Title").fill(title);
  if (instructions) await form.getByRole("textbox", { name: "Instructions" }).fill(instructions);
  return form;
}

// A null box (hidden or detached element) would otherwise surface as a TypeError.
async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`No bounding box for ${locator}; is it visible?`);
  return b;
}

// Titles in document order within a section.
const titles = (section: Locator) => section.getByRole("heading", { level: 3 });

test("template: admin builds, reorders, moves and removes steps; audit log reads correctly", async ({
  page,
}) => {
  // Both phases must be on screen for the pointer drag in step 5: mouse.move cannot reach an
  // off-viewport target, and autoscroll would make the drop point nondeterministic.
  await page.setViewportSize({ width: 1280, height: 1600 });

  // 1. Admin signs in and opens Runbook template.
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  // Admin pages live in the top bar's Admin menu.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Admin" }).click();
  await nav.getByRole("link", { name: "Runbook template" }).click();
  await expect(page.getByRole("heading", { name: "Runbook template", level: 1 })).toBeVisible();

  const pre = phase(page, "Pre-deployment");
  const post = phase(page, "Post-deployment");

  // 2. Two pre-deployment steps; the second has a fenced code block shown in Preview.
  let form = await addStep(page, "Pre-deployment", "Backup current code");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(titles(pre)).toHaveText(["Backup current code"]);

  form = await addStep(
    page,
    "Pre-deployment",
    TAG_TITLE,
    "Run:\n\n```\ngit tag v1.2.3\n```",
  );
  await form.getByRole("tablist", { name: "Instructions view" }).getByRole("tab", { name: "Preview" }).click();
  await expect(form.locator("pre code")).toContainText("git tag v1.2.3");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(titles(pre)).toHaveText(["Backup current code", TAG_TITLE]);

  // 3. A third.
  form = await addStep(page, "Pre-deployment", "Notify support");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(titles(pre)).toHaveText(["Backup current code", TAG_TITLE, "Notify support"]);

  // 4. Keyboard: Space picks up, ArrowUp moves, Space drops. The order survives a reload.
  const notifyHandle = page.getByRole("button", { name: "Reorder Notify support" });
  await notifyHandle.focus();
  await expect(notifyHandle).toBeFocused();
  await page.keyboard.press("Space");
  // dnd-kit attaches its key listener a tick after the pickup, so an early arrow can be lost.
  // The held step's own position only changes once a move registers, so press until it does.
  await expect(notifyHandle).toHaveAttribute("aria-pressed", "true");
  const restingY = (await box(notifyHandle)).y;
  await expect(async () => {
    if ((await box(notifyHandle)).y >= restingY) await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await box(notifyHandle)).y, { timeout: 500 }).toBeLessThan(
      restingY,
    );
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText("Notify support moved after Backup current code.")).toBeAttached();
  const orderSaved = page.waitForResponse(
    (r) => r.url().endsWith("/runbook-template/order") && r.request().method() === "POST",
  );
  await page.keyboard.press("Space");
  expect((await orderSaved).ok()).toBe(true);
  await expect(titles(pre)).toHaveText(["Backup current code", "Notify support", TAG_TITLE]);
  await page.reload();
  await expect(titles(pre)).toHaveText(["Backup current code", "Notify support", TAG_TITLE]);

  // 5. Real pointer drag of "Notify support" into the Post-deployment panel.
  const handle = page.getByRole("button", { name: "Reorder Notify support" });
  const target = post.locator(".phase-panel");
  await expect(handle, "drag handle must be on screen").toBeInViewport();
  await expect(target, "Post-deployment panel must be on screen").toBeInViewport();
  const from = await box(handle);
  const to = await box(target);
  const startX = from.x + from.width / 2;
  const startY = from.y + from.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  // Past the sensor's activation distance first, then travel in steps so dnd-kit sees each move.
  await page.mouse.move(startX, startY + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 });
  await page.waitForTimeout(150);
  // Dropped last in an empty phase, so the move is the PATCH alone (no order write follows).
  const moved = page.waitForResponse(
    (r) => /\/runbook-template\/steps\/[^/]+$/.test(r.url()) && r.request().method() === "PATCH",
  );
  await page.mouse.up();
  expect((await moved).ok()).toBe(true);
  await expect(titles(post)).toHaveText(["Notify support"]);
  await expect(titles(pre)).toHaveText(["Backup current code", TAG_TITLE]);
  await page.reload();
  await expect(titles(post)).toHaveText(["Notify support"]);
  await expect(titles(pre)).toHaveText(["Backup current code", TAG_TITLE]);

  // 6. A destination placeholder is refused in a global template.
  await pre
    .locator("li", { hasText: "Backup current code" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  const editForm = page.getByRole("form", { name: "Edit Backup current code" });
  await editForm.getByRole("textbox", { name: "Instructions" }).fill("Deploy to {{destination.code}}");
  await editForm.getByRole("button", { name: "Save" }).click();
  await expect(
    editForm.getByText(
      "{{destination.code}} can't be used here: global template steps run once per release.",
    ),
  ).toBeVisible();
  await editForm.getByRole("button", { name: "Cancel" }).click();
  await expect(editForm).toHaveCount(0);

  // 7. Remove "Backup current code" through the row's Remove, then confirm.
  await page.getByRole("button", { name: "Remove Backup current code" }).click();
  const confirm = page.getByRole("group", { name: "Remove Backup current code" });
  await expect(confirm.getByText('Remove "Backup current code" from the template?')).toBeVisible();
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(titles(pre)).toHaveText([TAG_TITLE]);

  // 8. The audit log, filtered to template changes, reads correctly.
  await page.goto("/admin/audit");
  const action = page.getByLabel("Action");
  await action.selectOption({ label: "Runbook template changes" });
  await expect(action.locator("option:checked")).toHaveText("Runbook template changes");
  await expect(page.getByText("Pre-deployment steps reordered").first()).toBeVisible();
  await expect(
    page.getByText('Template step "Notify support" moved to Post-deployment'),
  ).toBeVisible();
  // runbooks.spec.ts, which runs first, also removes a step with this title; either entry will do.
  await expect(page.getByText('Template step "Backup current code" removed').first()).toBeVisible();
  // The filter is really applied: the admin's own sign-in is not a template change.
  await expect(page.getByText("signed in")).toHaveCount(0);
});
