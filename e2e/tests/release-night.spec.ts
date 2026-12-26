import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

const ADMIN = { username: "admin", password: "e2e-admin-password-123" };
const TEMP_PASSWORD = "temporary-pass-4567";
const NEW_PASSWORD = "night-brand-new-pass-89";
const VERSION = "2526";
// Unique to this spec: every spec shares one database, so reusing a destination code,
// component name or username from another spec would collide.
const FIRST = { name: "Harbour", code: "HB" };
const SECOND = { name: "Summit", code: "SM" };
const COMPONENT = "Night Relay";
const DEPLOY = `Deploy ${COMPONENT}`;
const AD_HOC = "Drain night queues";
const SKIP_REASON = "Queues were already empty";
const FAIL_REASON = "Service did not start";
const CONTRIBUTOR = { username: "nightops", display: "Night Ops" };
const LEAD = { username: "nightlead", display: "Night Lead" };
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

async function createUser(
  page: Page,
  user: { username: string; display: string },
  role: "Contributor" | "Release Admin",
) {
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Create user" }).click();
  const form = page.getByRole("form", { name: "Create user" });
  await form.getByLabel("Username").fill(user.username);
  await form.getByLabel("Display name").fill(user.display);
  await form.getByLabel("Email").fill(`${user.username}@example.com`);
  await form.getByLabel("Role").selectOption({ label: role });
  await form.getByLabel("Temporary password").fill(TEMP_PASSWORD);
  await form.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByRole("row", { name: new RegExp(user.username) })).toBeVisible();
}

// First sign-in forces a password change; this leaves the user on the release page's Runbook tab.
async function signInAndOpenRelease(page: Page, username: string) {
  await signIn(page, username, TEMP_PASSWORD);
  await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();
  await page.getByLabel("Current password").fill(TEMP_PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Releases" }).click();
  await page.getByRole("link", { name: VERSION }).click();
  await expect(page.getByRole("heading", { name: `Release ${VERSION}`, level: 1 })).toBeVisible();
}

const openRunbook = async (page: Page, destination: { name: string; code: string }) => {
  await page.getByRole("tab", { name: "Runbook" }).click();
  // The tab's name carries the destination's progress in words, so match on the label alone.
  await page.getByRole("tab", { name: label(destination) }).click();
};

// Only the visible destination panel's steps are in the role tree.
const row = (page: Page, title: string): Locator =>
  page.getByRole("region", { name: "Deployment", exact: true }).locator("li", { hasText: title });

// The status word in the row's pill, not the row's button labels ("Done: ...").
const stepWord = (page: Page, title: string): Locator =>
  row(page, title).locator(".step-pill");

async function openMore(page: Page, title: string) {
  await page.getByRole("button", { name: `More actions for ${title}` }).click();
}

async function reasonAction(
  page: Page,
  title: string,
  verb: "Skip" | "Fail",
  submit: "Skip step" | "Mark failed",
  reason: string,
) {
  await openMore(page, title);
  await page.getByRole("button", { name: verb, exact: true }).click();
  const form = page.getByRole("form", { name: `${verb} ${title}` });
  await form.getByLabel("Reason").fill(reason);
  await form.getByRole("button", { name: submit }).click();
  await expect(form).toHaveCount(0);
}

test("release night: a contributor works a release to completion", async ({ browser }) => {
  const admin = await newSession(browser);
  const contrib = await newSession(browser);
  const lead = await newSession(browser);
  const ap = admin.page;
  const cp = contrib.page;
  const lp = lead.page;
  await ap.setViewportSize({ width: 1280, height: 1400 });

  try {
    // 1. Admin seeds two destinations, a component, two people and a release.
    await signIn(ap, ADMIN.username, ADMIN.password);
    await expect(ap.getByRole("button", { name: "Sign out" })).toBeVisible();

    await ap.goto("/admin/destinations");
    for (const d of [FIRST, SECOND]) {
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

    await createUser(ap, CONTRIBUTOR, "Contributor");
    await createUser(ap, LEAD, "Release Admin");

    await ap.goto("/releases");
    await ap.getByRole("button", { name: "Create release" }).click();
    const createForm = ap.getByRole("form", { name: "Create release" });
    await createForm.getByLabel("Version").fill(VERSION);
    const destinationBoxes = createForm.getByRole("group", { name: "Destinations", exact: true });
    for (const d of [FIRST, SECOND]) {
      await destinationBoxes.getByRole("checkbox", { name: label(d) }).check();
    }
    await createForm.getByRole("combobox", { name: "Component" }).selectOption({ label: COMPONENT });
    await createForm.getByRole("button", { name: "Add", exact: true }).click();
    await expect(
      createForm.getByRole("list", { name: "Components to add" }).getByText(COMPONENT),
    ).toBeVisible();
    await createForm.getByRole("button", { name: "Create release" }).click();
    await expect(ap).toHaveURL(new RegExp(`/releases/${VERSION}$`));
    await expect(ap.locator(".release-status")).toHaveText("Planning");

    // An ad hoc step for both destinations, so each runbook has two steps whatever the
    // shared template holds.
    await ap.getByRole("tab", { name: "Runbook" }).click();
    await ap.getByRole("button", { name: "Edit runbook", exact: true }).click();
    await ap.getByRole("region", { name: "Deployment", exact: true }).getByRole("button", { name: "Add step" }).click();
    const addForm = ap.getByRole("form", { name: "Add step" });
    await addForm.getByLabel("Title").fill(AD_HOC);
    await addForm.getByRole("button", { name: "Save" }).click();
    await expect(ap.getByRole("heading", { level: 3, name: AD_HOC })).toBeVisible();

    // 2. The Contributor works the first destination: Start then Done, and a skip.
    await signInAndOpenRelease(cp, CONTRIBUTOR.username);
    await openRunbook(cp, FIRST);

    // Still in Planning: the runbook can be read and noted, but nothing recorded.
    await expect(
      cp.getByText("Steps can be recorded once this release is marked ready."),
    ).toBeVisible();
    await expect(stepWord(cp, DEPLOY)).toHaveText("Not started");
    await expect(cp.getByRole("button", { name: `Start: ${DEPLOY}` })).toHaveCount(0);

    // The Admin marks it ready: nothing is missing, so one click does it.
    await ap.getByRole("button", { name: "Mark ready" }).click();
    await expect(ap.locator(".release-status")).toHaveText("Ready");

    // The Contributor's open page picks that up by itself (it refreshes every 5 seconds).
    const start = cp.getByRole("button", { name: `Start: ${DEPLOY}` });
    await expect(start).toBeVisible({ timeout: 15_000 });
    await start.click();
    await expect(stepWord(cp, DEPLOY)).toHaveText("In progress");
    await cp.getByRole("button", { name: `Done: ${DEPLOY}` }).click();
    await expect(stepWord(cp, DEPLOY)).toHaveText("Done");
    await expect(row(cp, DEPLOY)).toContainText(CONTRIBUTOR.display);
    // The first change moved the release out of Ready.
    await expect(cp.locator(".release-status")).toHaveText("In progress");

    await reasonAction(cp, AD_HOC, "Skip", "Skip step", SKIP_REASON);
    await expect(stepWord(cp, AD_HOC)).toHaveText("Skipped");
    await expect(row(cp, AD_HOC)).toContainText(SKIP_REASON);
    await expect(cp.getByRole("tab", { name: label(FIRST) })).toHaveAccessibleName(/all done/);

    // 3. Second destination: a failure, a retry and a completion.
    await cp.getByRole("tab", { name: label(SECOND) }).click();
    await expect(cp.getByText("Every destination is done.")).toHaveCount(0);
    await reasonAction(cp, DEPLOY, "Fail", "Mark failed", FAIL_REASON);
    await expect(stepWord(cp, DEPLOY)).toHaveText("Failed");
    await expect(row(cp, DEPLOY)).toContainText(FAIL_REASON);
    await expect(cp.getByRole("tab", { name: label(SECOND) })).toHaveAccessibleName(/a step failed/);

    await cp.getByRole("button", { name: `Retry: ${DEPLOY}` }).click();
    await expect(stepWord(cp, DEPLOY)).toHaveText("In progress");
    await cp.getByRole("button", { name: `Done: ${DEPLOY}` }).click();
    await expect(row(cp, DEPLOY)).toContainText("failed earlier, resolved");

    await expect(cp.getByText("Every destination is done.")).toHaveCount(0);
    await cp.getByRole("button", { name: `Done: ${AD_HOC}` }).click();
    await expect(cp.getByText("Every destination is done.")).toBeVisible();
    // Marking complete is for those who manage releases.
    await expect(cp.getByRole("button", { name: "Mark complete" })).toHaveCount(0);

    // 4. A Release Admin marks it complete.
    await signInAndOpenRelease(lp, LEAD.username);
    await expect(lp.getByText("Every destination is done.")).toBeVisible();
    await lp.getByRole("button", { name: "Mark complete" }).click();
    await expect(lp.getByText(/^Completed .* by Night Lead\.$/)).toBeVisible();
    await expect(lp.locator(".release-status")).toHaveText("Completed");
    await expect(lp.getByRole("button", { name: "Mark complete" })).toHaveCount(0);

    // Completed means read-only: no status buttons remain on any step.
    // Each panel must have rendered its steps before an absence means anything.
    for (const [d, titles] of [
      [FIRST, [DEPLOY, AD_HOC]],
      [SECOND, [DEPLOY, AD_HOC]],
    ] as const) {
      await openRunbook(lp, d);
      await expect(stepWord(lp, titles[0])).toHaveText("Done");
      await expect(stepWord(lp, titles[1])).toHaveText(d === FIRST ? "Skipped" : "Done");
      await expect(lp.getByRole("button", { name: /^(Start|Done|Retry): / })).toHaveCount(0);
      await expect(lp.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
    }

    // 5. An Admin reopens it with a reason; steps have started, so it is In progress.
    await ap.reload();
    await ap.getByRole("button", { name: "Reopen release" }).click();
    const reopenForm = ap.getByRole("form", { name: "Reopen release" });
    await reopenForm.getByLabel("Reason").fill("Late fix needed");
    await reopenForm.getByRole("button", { name: "Reopen release" }).click();
    await expect(ap.getByRole("status").filter({ hasText: "Release reopened." })).toBeVisible();
    await expect(ap.locator(".release-status")).toHaveText("In progress");
  } finally {
    await admin.context.close();
    await contrib.context.close();
    await lead.context.close();
  }
});
