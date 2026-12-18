import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TEMP_PASSWORD = "temporary-pass-4567";
const NEW_PASSWORD = "runbooker-brand-new-pass-89";
const VERSION = "2524";
// A far-off year, so the page always shows it (the year is only shown when not the current one).
const NORDICS_PLANNED = "2031-03-14";
// Distinct from the other specs' Europe/Australia and Email Service: every spec shares one
// database, so reusing a destination code or component name would collide.
const NORDICS = { name: "Nordics", code: "NX" };
const PACIFIC = { name: "Pacific", code: "PX" };
const COMPONENT = "Mail Gateway";
// Unique to this spec: template.spec.ts uses its own titles, so neither can match the other's.
const BACKUP = "Runbook spec backup";
const SMOKE_TEMPLATE = "Runbook spec smoke test {{release.version}}";
const SMOKE = `Runbook spec smoke test ${VERSION}`;
const DEPLOY = `Deploy ${COMPONENT}`;
const AD_HOC = "Update IIS config";
const AD_HOC_NOTES = "Set the bindings.";
const label = (d: { name: string; code: string }) => `${d.name} (${d.code})`;

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function newSession(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

async function openTemplate(page: Page) {
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Admin" }).click();
  await nav.getByRole("link", { name: "Runbook template" }).click();
  await expect(page.getByRole("heading", { name: "Runbook template", level: 1 })).toBeVisible();
}

async function addTemplateStep(page: Page, section: "Pre-deployment" | "Post-deployment", title: string) {
  const region = page.getByRole("region", { name: section });
  await region.getByRole("button", { name: `Add ${section.toLowerCase()} step` }).click();
  const form = page.getByRole("form", { name: "Add step" });
  await form.getByLabel("Title").fill(title);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(region.getByRole("heading", { level: 3, name: title })).toBeVisible();
}

async function removeTemplateStep(page: Page, title: string) {
  await page.getByRole("button", { name: `Remove ${title}` }).click();
  await page
    .getByRole("group", { name: `Remove ${title}` })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 3, name: title })).toHaveCount(0);
}

// The visible destination panel's phase sections; hidden panels are excluded from role queries.
const phase = (page: Page, name: string): Locator => page.getByRole("region", { name, exact: true });
const stepTitles = (section: Locator) => section.getByRole("heading", { level: 3 });

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`No bounding box for ${locator}; is it visible?`);
  return b;
}

async function editRunbook(page: Page) {
  await page.getByRole("button", { name: "Edit runbook", exact: true }).click();
}

async function expectRunbook(
  page: Page,
  destination: { name: string; code: string },
  deployTitles: string[],
) {
  await page.getByRole("tab", { name: label(destination) }).click();
  await expect(stepTitles(phase(page, "Pre-deployment"))).toHaveText([BACKUP]);
  await expect(stepTitles(phase(page, "Deployment"))).toHaveText(deployTitles);
  await expect(stepTitles(phase(page, "Post-deployment"))).toHaveText([SMOKE]);
}

test("runbooks: generated from template and scope, ad hoc steps, reorder, history", async ({
  browser,
}) => {
  const admin = await newSession(browser);
  const contrib = await newSession(browser);
  const ap = admin.page;
  const cp = contrib.page;
  await ap.setViewportSize({ width: 1280, height: 1400 });
  // Titles actually created, so the cleanup only removes what exists.
  const templateSteps: string[] = [];

  try {
    // 1. Admin sets up the template, destinations, a component and a Contributor.
    await signIn(ap, ADMIN.username, ADMIN.password);
    await expect(ap.getByRole("button", { name: "Sign out" })).toBeVisible();
    await openTemplate(ap);
    await expect(ap.getByRole("heading", { name: "Runbook template", level: 1 })).toBeVisible();
    await addTemplateStep(ap, "Pre-deployment", BACKUP);
    templateSteps.push(BACKUP);
    await addTemplateStep(ap, "Post-deployment", SMOKE_TEMPLATE);
    templateSteps.push(SMOKE_TEMPLATE);

    await ap.goto("/admin/destinations");
    for (const d of [NORDICS, PACIFIC]) {
      await ap.getByRole("button", { name: "Add destination" }).click();
      const form = ap.getByRole("form", { name: "Add destination" });
      await form.getByLabel("Name").fill(d.name);
      await form.getByLabel("Code").fill(d.code);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(ap.getByRole("status").filter({ hasText: `${d.name} was added.` })).toBeVisible();
    }

    await ap.goto("/admin/components");
    await ap.getByRole("button", { name: "Add component" }).click();
    const componentForm = ap.getByRole("form", { name: "Add component" });
    await componentForm.getByLabel("Name").fill(COMPONENT);
    await componentForm.getByLabel("Deployment method").selectOption({ label: "Bamboo" });
    await componentForm.getByRole("button", { name: "Save" }).click();
    await expect(ap.getByRole("status").filter({ hasText: `${COMPONENT} was added.` })).toBeVisible();

    await ap.goto("/admin/users");
    await ap.getByRole("button", { name: "Create user" }).click();
    const userForm = ap.getByRole("form", { name: "Create user" });
    await userForm.getByLabel("Username").fill("runbooker");
    await userForm.getByLabel("Display name").fill("Run Booker");
    await userForm.getByLabel("Email").fill("run.booker@example.com");
    await userForm.getByLabel("Role").selectOption({ label: "Contributor" });
    await userForm.getByLabel("Temporary password").fill(TEMP_PASSWORD);
    await userForm.getByRole("button", { name: "Create user" }).click();
    await expect(ap.getByRole("row", { name: /runbooker/ })).toBeVisible();

    // 2. Admin creates the release with both destinations and the component in one step.
    await ap.goto("/releases");
    await ap.getByRole("button", { name: "Create release" }).click();
    const createForm = ap.getByRole("form", { name: "Create release" });
    await createForm.getByLabel("Version").fill(VERSION);
    await createForm.getByLabel("Git branch").fill(`release/${VERSION}`);
    // The catalogue is shared with other specs, so tick only this spec's destinations.
    const destinationBoxes = createForm.getByRole("group", { name: "Destinations", exact: true });
    for (const d of [NORDICS, PACIFIC]) {
      await destinationBoxes.getByRole("checkbox", { name: label(d) }).check();
    }
    // The owner defaults to the signed-in user; a planned date is entered for Nordics only.
    await expect(createForm.getByRole("combobox", { name: "Release owner" })).toHaveValue(/.+/);
    await expect(
      createForm.getByRole("combobox", { name: "Release owner" }).locator("option:checked"),
    ).toHaveText("E2E Admin (you)");
    await createForm.getByLabel(`Planned date for ${NORDICS.name}`).fill(NORDICS_PLANNED);
    await createForm.getByRole("combobox", { name: "Component" }).selectOption({ label: COMPONENT });
    await createForm.getByRole("button", { name: "Add", exact: true }).click();
    const pending = createForm.getByRole("list", { name: "Components to add" });
    await expect(pending.getByText(COMPONENT)).toBeVisible();
    await createForm.getByRole("button", { name: `Destinations for ${COMPONENT}` }).click();
    // Ticked by default: a new component goes to every destination.
    const pendingBoxes = pending.getByRole("group", { name: "Destinations" });
    for (const d of [NORDICS, PACIFIC]) {
      await expect(pendingBoxes.getByRole("checkbox", { name: label(d) })).toBeChecked();
    }
    await createForm.getByRole("button", { name: "Create release" }).click();
    await expect(ap).toHaveURL(new RegExp(`/releases/${VERSION}$`));
    await expect(ap.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
    await expect(ap.locator(".release-owner")).toHaveText("Owner: E2E Admin");
    const componentEntry = ap.getByRole("listitem").filter({ hasText: COMPONENT });
    await expect(componentEntry).toContainText("All destinations");
    // The planned date typed at create shows beside its destination; the other has none.
    await expect(
      ap.getByRole("listitem").filter({ hasText: label(NORDICS) }).filter({ hasText: "Planned for" }),
    ).toContainText("2031");
    await expect(
      ap.getByRole("listitem").filter({ hasText: label(PACIFIC) }).filter({ hasText: "No planned date" }),
    ).toBeVisible();

    // 3. Both runbooks are generated from the template and the component.
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await expectRunbook(ap, NORDICS, [DEPLOY]);
    await expectRunbook(ap, PACIFIC, [DEPLOY]);

    // 4. Unticking Pacific in the component's Destinations form drops Pacific's Deploy step.
    await ap.getByRole("tab", { name: "Overview" }).click();
    await ap.getByRole("button", { name: "Edit components", exact: true }).click();
    await ap.getByRole("button", { name: `Destinations for ${COMPONENT}` }).click();
    const scopeForm = ap.getByRole("form", { name: `Destinations for ${COMPONENT}` });
    // "All destinations" opens with every box ticked.
    for (const d of [NORDICS, PACIFIC]) {
      await expect(scopeForm.getByRole("checkbox", { name: label(d) })).toBeChecked();
    }
    await scopeForm.getByRole("checkbox", { name: label(PACIFIC) }).uncheck();
    await scopeForm.getByRole("button", { name: "Save" }).click();
    await expect(scopeForm).toHaveCount(0);
    await expect(componentEntry).toContainText(NORDICS.code);
    await expect(componentEntry).not.toContainText(PACIFIC.code);
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await expectRunbook(ap, PACIFIC, []);
    await expectRunbook(ap, NORDICS, [DEPLOY]);

    // Ticking every box again is "all": Pacific's Deploy step comes back.
    await ap.getByRole("tab", { name: "Overview" }).click();
    await ap.getByRole("button", { name: `Destinations for ${COMPONENT}` }).click();
    await scopeForm.getByRole("checkbox", { name: label(PACIFIC) }).check();
    await scopeForm.getByRole("button", { name: "Save" }).click();
    await expect(scopeForm).toHaveCount(0);
    await expect(componentEntry).toContainText("All destinations");
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await expectRunbook(ap, PACIFIC, [DEPLOY]);

    // Removing Pacific's Deploy step narrows the component, and the Overview follows.
    await editRunbook(ap);
    await ap.getByRole("button", { name: `Remove ${DEPLOY}` }).click();
    const removeConfirm = ap.getByRole("group", { name: `Remove ${DEPLOY}` });
    await expect(
      removeConfirm.getByText(
        `Remove "${DEPLOY}" from ${PACIFIC.name}? ${COMPONENT} will no longer go to ${PACIFIC.name}.`,
      ),
    ).toBeVisible();
    await removeConfirm.getByRole("button", { name: "Remove", exact: true }).click();
    await expectRunbook(ap, PACIFIC, []);
    await ap.getByRole("tab", { name: "Overview" }).click();
    await expect(componentEntry).toContainText(NORDICS.code);
    await expect(componentEntry).not.toContainText(PACIFIC.code);
    await expect(componentEntry).not.toContainText("All destinations");
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await expectRunbook(ap, NORDICS, [DEPLOY]);

    // 5. The Contributor adds an ad hoc step to Nordics only, and edits it.
    await signIn(cp, "runbooker", TEMP_PASSWORD);
    await expect(cp.getByRole("heading", { name: "Change password" })).toBeVisible();
    await cp.getByLabel("Current password").fill(TEMP_PASSWORD);
    await cp.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await cp.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await cp.getByRole("button", { name: "Change password" }).click();
    await cp.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Releases" }).click();
    await cp.getByRole("link", { name: VERSION }).click();
    await expect(cp.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
    await cp.getByRole("tab", { name: "Runbook" }).click();
    await cp.getByRole("tab", { name: label(NORDICS) }).click();

    await editRunbook(cp);
    await phase(cp, "Deployment").getByRole("button", { name: "Add step" }).click();
    const addForm = cp.getByRole("form", { name: "Add step" });
    await addForm.getByLabel("Title").fill(AD_HOC);
    await addForm.getByRole("checkbox", { name: label(PACIFIC) }).uncheck();
    await addForm.getByRole("button", { name: "Save" }).click();
    await expect(stepTitles(phase(cp, "Deployment"))).toHaveText([DEPLOY, AD_HOC]);

    const adHocRow = phase(cp, "Deployment").locator("li", { hasText: AD_HOC });
    await adHocRow.getByRole("button", { name: "Edit", exact: true }).click();
    const editForm = cp.getByRole("form", { name: `Edit ${AD_HOC}` });
    await editForm.getByRole("textbox", { name: "Instructions" }).fill(AD_HOC_NOTES);
    await editForm.getByRole("button", { name: "Save" }).click();
    await expect(editForm).toHaveCount(0);
    // The edit persisted: the saved instructions are on the row.
    await expect(adHocRow).toContainText(AD_HOC_NOTES);

    // Template-sourced steps are not the Contributor's to edit.
    const backupRow = phase(cp, "Pre-deployment").locator("li", { hasText: BACKUP });
    await expect(backupRow).toBeVisible();
    await expect(backupRow.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

    // Pacific did not get the ad hoc step.
    await cp.getByRole("tab", { name: label(PACIFIC) }).click();
    await expect(stepTitles(phase(cp, "Deployment"))).toHaveCount(0);

    // 6. The Admin reorders Nordics' Deployment by keyboard; the order survives a reload.
    await ap.reload();
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await ap.getByRole("tab", { name: label(NORDICS) }).click();
    const deployment = phase(ap, "Deployment");
    await expect(stepTitles(deployment)).toHaveText([DEPLOY, AD_HOC]);

    await editRunbook(ap);
    const handle = ap.getByRole("button", { name: `Reorder ${AD_HOC}` });
    await handle.focus();
    await expect(handle).toBeFocused();
    await ap.keyboard.press("Space");
    // dnd-kit attaches its key listener a tick after the pickup, so an early arrow can be lost.
    await expect(handle).toHaveAttribute("aria-pressed", "true");
    const restingY = (await box(handle)).y;
    await expect(async () => {
      if ((await box(handle)).y >= restingY) await ap.keyboard.press("ArrowUp");
      await expect.poll(async () => (await box(handle)).y, { timeout: 500 }).toBeLessThan(restingY);
    }).toPass({ timeout: 10_000 });
    const saved = ap.waitForResponse(
      (r) => r.url().endsWith("/order") && r.request().method() === "POST",
    );
    await ap.keyboard.press("Space");
    expect((await saved).ok()).toBe(true);
    await expect(stepTitles(deployment)).toHaveText([AD_HOC, DEPLOY]);

    await ap.reload();
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await ap.getByRole("tab", { name: label(NORDICS) }).click();
    await expect(stepTitles(phase(ap, "Deployment"))).toHaveText([AD_HOC, DEPLOY]);

    // 7. History reads as sentences.
    await ap.getByRole("tab", { name: "History" }).click();
    const history = ap.getByRole("region", { name: "Release history" });
    // Nordics was added with a planned date, which the history words differently from Pacific.
    await expect(history.getByText(`${NORDICS.name} added to release ${VERSION}, planned for`)).toBeVisible();
    await expect(history.getByText(`${PACIFIC.name} added to release ${VERSION}`)).toBeVisible();
    await expect(history.getByText(`Release ${VERSION} created with E2E Admin as owner`)).toBeVisible();
    await expect(history.getByText(`Step "${AD_HOC}" added to ${NORDICS.name}`)).toBeVisible();
  } finally {
    // The template is shared with template.spec.ts, which expects to start from an empty one,
    // so these steps go even when the test failed part-way.
    try {
      if (templateSteps.length > 0) {
        await openTemplate(ap);
        for (const title of templateSteps) await removeTemplateStep(ap, title);
      }
    } finally {
      await admin.context.close();
      await contrib.context.close();
    }
  }
});

test("an Admin adds a pipeline URL to one destination's Deploy step", async ({ browser }) => {
  // Its own release, destinations and component, so it shares nothing with the test above.
  const version = "2530";
  const east = { name: "Eastgate", code: "EG" };
  const west = { name: "Westgate", code: "WG" };
  const component = "Pipeline API";
  const deploy = `Deploy ${component}`;
  const run = "https://dev.azure.com/example/project/_build/results?buildId=42";
  const admin = await newSession(browser);
  const ap = admin.page;
  await ap.setViewportSize({ width: 1280, height: 1400 });

  try {
    await signIn(ap, ADMIN.username, ADMIN.password);
    await expect(ap.getByRole("button", { name: "Sign out" })).toBeVisible();

    await ap.goto("/admin/destinations");
    for (const d of [east, west]) {
      await ap.getByRole("button", { name: "Add destination" }).click();
      const form = ap.getByRole("form", { name: "Add destination" });
      await form.getByLabel("Name").fill(d.name);
      await form.getByLabel("Code").fill(d.code);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(ap.getByRole("status").filter({ hasText: `${d.name} was added.` })).toBeVisible();
    }

    await ap.goto("/admin/components");
    await ap.getByRole("button", { name: "Add component" }).click();
    const componentForm = ap.getByRole("form", { name: "Add component" });
    await componentForm.getByLabel("Name").fill(component);
    await componentForm
      .getByLabel("Deployment method")
      .selectOption({ label: "Azure DevOps Pipeline" });
    await componentForm.getByRole("button", { name: "Save" }).click();
    await expect(ap.getByRole("status").filter({ hasText: `${component} was added.` })).toBeVisible();

    await ap.goto("/releases");
    await ap.getByRole("button", { name: "Create release" }).click();
    const createForm = ap.getByRole("form", { name: "Create release" });
    await createForm.getByLabel("Version").fill(version);
    await createForm.getByLabel("Git branch").fill(`release/${version}`);
    const boxes = createForm.getByRole("group", { name: "Destinations", exact: true });
    for (const d of [east, west]) await boxes.getByRole("checkbox", { name: label(d) }).check();
    await createForm.getByRole("combobox", { name: "Component" }).selectOption({ label: component });
    await createForm.getByRole("button", { name: "Add", exact: true }).click();
    await createForm.getByRole("button", { name: "Create release" }).click();
    await expect(ap.getByRole("heading", { name: `Release ${version}`, level: 1 })).toBeVisible();

    await ap.getByRole("tab", { name: "Runbook" }).click();
    await ap.getByRole("tab", { name: label(west) }).click();
    const westDeploy = phase(ap, "Deployment").getByRole("listitem").filter({ hasText: deploy });
    await expect(westDeploy).toContainText("No pipeline link");
    await editRunbook(ap);
    await westDeploy.getByRole("button", { name: "Edit", exact: true }).click();
    const form = ap.getByRole("form", { name: `Edit ${deploy}` });
    await form.getByLabel("Azure DevOps Pipeline URL").fill(run);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);
    await ap.getByRole("button", { name: "Done editing runbook" }).click();

    const link = westDeploy.getByRole("link", {
      name: `Open pipeline for ${deploy}, ${label(west)}, in Azure DevOps (opens in a new tab)`,
    });
    await expect(link).toHaveAttribute("href", run);
    await expect(link).toHaveAttribute("target", "_blank");

    // One URL per destination: Eastgate's copy of the step still has none.
    await ap.getByRole("tab", { name: label(east) }).click();
    const eastDeploy = phase(ap, "Deployment").getByRole("listitem").filter({ hasText: deploy });
    await expect(eastDeploy).toContainText("No pipeline link");
    await expect(eastDeploy.getByRole("link")).toHaveCount(0);
  } finally {
    await admin.context.close();
  }
});
