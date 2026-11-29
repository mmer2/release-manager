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

// Titles in document order within a section.
const titles = (section: Locator) => section.getByRole("heading", { level: 3 });

test("template: admin builds, reorders, moves and removes steps; audit log reads correctly", async ({
  page,
}) => {
  // 1. Admin signs in and opens Runbook template.
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Runbook template" })
    .click();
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
  const restingY = (await notifyHandle.boundingBox())!.y;
  await expect(async () => {
    if ((await notifyHandle.boundingBox())!.y >= restingY) await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await notifyHandle.boundingBox())!.y, { timeout: 500 }).toBeLessThan(
      restingY,
    );
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText("Notify support moved after Backup current code.")).toBeAttached();
  await page.keyboard.press("Space");
  await expect(titles(pre)).toHaveText(["Backup current code", "Notify support", TAG_TITLE]);
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(titles(pre)).toHaveText(["Backup current code", "Notify support", TAG_TITLE]);

  // 5. Real pointer drag of "Notify support" into the Post-deployment panel.
  // Both phases must be on screen: mouse.move cannot reach an off-viewport target, and the
  // drag's autoscroll would make the drop point nondeterministic.
  await page.setViewportSize({ width: 1280, height: 1600 });
  const handle = page.getByRole("button", { name: "Reorder Notify support" });
  const target = post.locator(".phase-panel");
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  const startX = from.x + from.width / 2;
  const startY = from.y + from.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  // Past the sensor's activation distance first, then travel in steps so dnd-kit sees each move.
  await page.mouse.move(startX, startY + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(titles(post)).toHaveText(["Notify support"]);
  await expect(titles(pre)).toHaveText(["Backup current code", TAG_TITLE]);
  await page.waitForLoadState("networkidle");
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
  await page.getByLabel("Action").selectOption({ label: "Runbook template changes" });
  await expect(page.getByText("Pre-deployment steps reordered").first()).toBeVisible();
  await expect(
    page.getByText('Template step "Notify support" moved to Post-deployment'),
  ).toBeVisible();
  await expect(page.getByText('Template step "Backup current code" removed')).toBeVisible();
});
