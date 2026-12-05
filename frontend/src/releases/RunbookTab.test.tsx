import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { ReleasePage } from "./ReleasePage";

type Release = components["schemas"]["ReleaseOut"];
type Runbook = components["schemas"]["RunbookOut"];
type RunbookDestination = components["schemas"]["RunbookDestinationOut"];
type Step = components["schemas"]["RunbookStepOut"];
type ReleaseDestination = components["schemas"]["ReleaseDestinationOut"];

const ADMIN_ID = meFixture.id;
const CONTRIBUTOR_ID = "5d6c1b0e-1111-4c22-9a33-444455556666";
const LEAD_ID = "7e7e7e7e-2222-4c22-9a33-777788889999";

const admin = {
  ...meFixture,
  permissions: [
    "view",
    "manage_releases",
    "reopen_releases",
    "add_release_components",
    "edit_any_release_component",
  ],
};
const contributor = {
  ...meFixture,
  id: CONTRIBUTOR_ID,
  display_name: "Cara Contributor",
  role: "contributor",
  permissions: ["view", "add_release_components"],
};

const BASE = "/api/v1/releases/2524";
const person = (id: string, display_name: string) => ({ id, display_name });
const devAdmin = person(ADMIN_ID, "Dev Admin");
const cara = person(CONTRIBUTOR_ID, "Cara Contributor");
const lee = person(LEAD_ID, "Lee Lead");

const AU: ReleaseDestination = {
  id: "rd-au",
  destination: { id: "d-au", name: "Australia", code: "AU", is_active: true },
  planned_on: null,
  status: "not_started",
  done_count: 0,
  total_count: 0,
  started_at: null,
  completed_at: null,
};
const EU: ReleaseDestination = {
  id: "rd-eu",
  destination: { id: "d-eu", name: "Europe", code: "EU", is_active: true },
  planned_on: "2026-12-10",
  status: "not_started",
  done_count: 0,
  total_count: 0,
  started_at: null,
  completed_at: null,
};
const US: ReleaseDestination = {
  id: "rd-us",
  destination: { id: "d-us", name: "United States", code: "US", is_active: true },
  planned_on: null,
  status: "not_started",
  done_count: 0,
  total_count: 0,
  started_at: null,
  completed_at: null,
};

let counter = 0;
function step(phase: Step["phase"], title: string, extra: Partial<Step> = {}): Step {
  counter += 1;
  return {
    id: `step-${counter}`,
    phase,
    title,
    instructions_md: "",
    notes_md: "",
    source: "template",
    component: null,
    added_by: devAdmin,
    row_version: 1,
    status: "not_started",
    status_reason: null,
    started: null,
    completed: null,
    last_failed: null,
    last_failure_reason: null,
    has_started: false,
    ...extra,
  };
}

/** One destination's runbook: template steps around a component step and two ad hoc ones. */
function runbookFor(rd: ReleaseDestination): RunbookDestination {
  const code = rd.destination.code;
  return {
    ...rd,
    phases: {
      pre_deployment: [
        step("pre_deployment", "Backup current code", {
          id: `${code}-backup`,
          instructions_md: "Copy the **live** folder to the backup share.",
        }),
        step("pre_deployment", "Tag release 2524", {
          id: `${code}-tag`,
          instructions_md: "```\ngit tag v2524\n```",
        }),
      ],
      deployment: [
        step("deployment", "Deploy Email Service", {
          id: `${code}-email`,
          source: "component",
          component: { id: "e-email", name: "Email Service" },
          added_by: lee,
        }),
        step("deployment", "Update IIS config", {
          id: `${code}-iis`,
          source: "ad_hoc",
          added_by: cara,
          instructions_md: "Raise the upload limit.",
        }),
        step("deployment", "Restart workers", {
          id: `${code}-restart`,
          source: "ad_hoc",
          added_by: lee,
        }),
      ],
      post_deployment: [
        step("post_deployment", "Smoke test 2524", { id: `${code}-smoke` }),
      ],
    },
  };
}

const release = (overrides: Partial<Release> = {}): Release => ({
  version: "2524",
  status: "planning",
  git_branch: "release/2524",
  summary_md: "",
  links: [],
  components: [],
  destinations: [AU, EU, US],
  status_reason: null,
  created_at: "2026-11-18T09:00:00Z",
  created_by: devAdmin,
  updated_at: "2026-11-18T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  ...overrides,
});

/** A runbook the handlers read and write, so the tab sees its own writes after a refetch. */
function serve(
  me: object,
  {
    rel = release(),
    runbook = { destinations: [runbookFor(AU), runbookFor(EU), runbookFor(US)] },
  }: { rel?: Release; runbook?: Runbook } = {},
) {
  const state = { runbook, gets: 0 };
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get(BASE, () => HttpResponse.json(rel)),
    http.get("/api/v1/destinations", () => HttpResponse.json([])),
    http.get("/api/v1/components", () => HttpResponse.json([])),
    http.get(`${BASE}/runbook`, () => {
      state.gets += 1;
      return HttpResponse.json(state.runbook);
    }),
  );
  return state;
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/releases/:version" element={<ReleasePage />} />
    </Routes>,
    "/releases/2524",
  );
}

/** Opens the Runbook tab and waits for the first destination's runbook. */
async function openRunbook() {
  await screen.findByRole("heading", { level: 1, name: "Release 2524" });
  await userEvent.click(screen.getByRole("tab", { name: "Runbook" }));
  return screen.getByRole("tabpanel", { name: "Runbook" });
}

/** A runbook shows its steps only; its tools appear once Edit runbook is pressed. */
async function editRunbook() {
  await userEvent.click(
    await within(destinationPanel()).findByRole("button", { name: "Edit runbook" }),
  );
}

/** The selected destination's panel: the one its tab controls. */
function destinationPanel() {
  const tab = within(screen.getByRole("tablist", { name: "Destinations" }))
    .getAllByRole("tab")
    .find((t) => t.getAttribute("aria-selected") === "true")!;
  return document.getElementById(tab.getAttribute("aria-controls")!)!;
}

const section = (name: string) =>
  within(destinationPanel()).getByRole("region", { name });
const titlesIn = (name: string) =>
  within(section(name))
    .queryAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);
const rowOf = (title: string) =>
  within(destinationPanel())
    .getByRole("heading", { level: 3, name: title })
    .closest("li")!;

// jsdom has no layout. dnd-kit's keyboard sensor finds the next step by its rect, so give each
// row a box stacked by its place in its list.
function stackRowsVertically() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const row = this.closest("li");
    const list = row?.parentElement;
    const lists = [...document.querySelectorAll("ul")];
    const top =
      row && list
        ? lists.indexOf(list as HTMLUListElement) * 1000 +
          [...list.children].indexOf(row) * 60
        : 99999;
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      bottom: top + 50,
      right: 600,
      width: 600,
      height: 50,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Runbook tab", () => {
  it("shows a runbook per destination with three phases", async () => {
    serve(admin);
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Release 2524" });

    // Overview, Runbook, History: the runbook sits between them.
    const pageTabs = within(screen.getByRole("tablist", { name: "Release 2524" }));
    expect(pageTabs.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Overview",
      "Runbook",
      "History",
    ]);
    await openRunbook();

    const switcher = await screen.findByRole("tablist", { name: "Destinations" });
    const tabs = within(switcher).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["AU", "EU", "US"]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    // The code is what shows; the full name is what is read.
    expect(within(switcher).getByRole("tab", { name: /Europe/ })).toBe(tabs[1]);

    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });
    expect(
      within(destinationPanel())
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(["Pre-deployment", "Deployment", "Post-deployment"]);
    expect(titlesIn("Pre-deployment")).toEqual([
      "Backup current code",
      "Tag release 2524",
    ]);
    expect(titlesIn("Deployment")).toEqual([
      "Deploy Email Service",
      "Update IIS config",
      "Restart workers",
    ]);
    expect(titlesIn("Post-deployment")).toEqual(["Smoke test 2524"]);
    expect(within(destinationPanel()).getByText("live").tagName).toBe("STRONG");

    await userEvent.click(within(switcher).getByRole("tab", { name: /Europe/ }));
    expect(within(switcher).getByRole("tab", { name: /Europe/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await editRunbook();
    expect(rowOf("Backup current code").querySelector("[id]")?.id).toContain("EU-backup");

    // No numbers anywhere: no ordered lists and no number standing alone in a row.
    expect(document.querySelector("ol")).toBeNull();
    for (const row of within(destinationPanel()).getAllByRole("listitem")) {
      for (const el of row.querySelectorAll("*")) {
        expect(el.textContent?.trim()).not.toMatch(/^\d+\.?$/);
      }
    }
  });

  it("source lines name where each step came from", async () => {
    const au = runbookFor(AU);
    au.phases.deployment.push(
      step("deployment", "Ship the PDF renderer", {
        source: "component",
        component: { id: "e-pdf", name: "PDF Service" },
      }),
    );
    serve(admin, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });

    expect(rowOf("Backup current code")).toHaveTextContent("From the template");
    // The title already names the component; the line only says so once it is renamed.
    expect(rowOf("Deploy Email Service")).toHaveTextContent("From the components");
    expect(rowOf("Deploy Email Service")).not.toHaveTextContent("Deploys");
    expect(rowOf("Ship the PDF renderer")).toHaveTextContent("Deploys PDF Service");
    expect(rowOf("Update IIS config")).toHaveTextContent("Added by Cara Contributor");
    expect(rowOf("Restart workers")).toHaveTextContent("Added by Lee Lead");
  });

  it("adds an ad hoc step to chosen destinations", async () => {
    const state = serve(admin);
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${BASE}/runbook/steps`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        const created: Step[] = [];
        for (const rd of state.runbook.destinations) {
          if (!(body.destination_ids as string[]).includes(rd.id)) continue;
          const s = step("deployment", body.title as string, {
            source: "ad_hoc",
            added_by: devAdmin,
          });
          rd.phases.deployment.push(s);
          created.push(s);
        }
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });
    await editRunbook();

    // Add step lives at the foot of Deployment only.
    expect(
      within(section("Pre-deployment")).queryByRole("button", { name: "Add step" }),
    ).toBeNull();
    await userEvent.click(
      within(section("Deployment")).getByRole("button", { name: "Add step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    expect(section("Deployment")).toContainElement(form);
    const group = within(form).getByRole("group", { name: "Destinations" });
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).toBeChecked();
    expect(group).toHaveAccessibleDescription(
      "Adds a separate copy to each destination.",
    );

    await userEvent.click(within(group).getByRole("checkbox", { name: /United States/ }));
    await userEvent.type(within(form).getByLabelText("Title"), "Recycle app pool");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText('"Recycle app pool" was added.')).toBeInTheDocument();
    expect(body).toEqual({
      title: "Recycle app pool",
      instructions_md: "",
      notes_md: "",
      destination_ids: ["rd-au", "rd-eu"],
    });
    await waitFor(() =>
      expect(titlesIn("Deployment")).toEqual([
        "Deploy Email Service",
        "Update IIS config",
        "Restart workers",
        "Recycle app pool",
      ]),
    );
    expect(screen.queryByRole("form", { name: "Add step" })).toBeNull();
  });

  it("edits a step", async () => {
    const state = serve(admin);
    let body: unknown;
    server.use(
      http.patch(`${BASE}/runbook/steps/AU-tag`, async ({ request }) => {
        body = await request.json();
        const s = state.runbook.destinations[0].phases.pre_deployment[1];
        s.title = "Tag release 2524 and push";
        s.row_version = 2;
        return HttpResponse.json(s);
      }),
    );
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", { name: "Tag release 2524" });
    await editRunbook();

    await userEvent.click(
      within(rowOf("Tag release 2524")).getByRole("button", { name: "Edit" }),
    );
    const form = screen.getByRole("form", { name: "Edit Tag release 2524" });
    // Editing changes one step; there is no destination choice.
    expect(within(form).queryByRole("group", { name: "Destinations" })).toBeNull();
    const title = within(form).getByLabelText("Title");
    await userEvent.type(title, " and push");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText('"Tag release 2524 and push" was saved.'),
    ).toBeInTheDocument();
    expect(body).toEqual({ row_version: 1, title: "Tag release 2524 and push" });
    await waitFor(() =>
      expect(titlesIn("Pre-deployment")).toEqual([
        "Backup current code",
        "Tag release 2524 and push",
      ]),
    );
  });

  it("removes a step after confirmation", async () => {
    const state = serve(admin);
    let url: URL | undefined;
    server.use(
      http.delete(`${BASE}/runbook/steps/AU-smoke`, ({ request }) => {
        url = new URL(request.url);
        state.runbook.destinations[0].phases.post_deployment = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", { name: "Smoke test 2524" });
    await editRunbook();

    await userEvent.click(screen.getByRole("button", { name: "Remove Smoke test 2524" }));
    const strip = screen.getByRole("group", { name: "Remove Smoke test 2524" });
    expect(strip).toHaveTextContent('Remove "Smoke test 2524" from Australia?');
    expect(within(strip).getByRole("button", { name: "Keep" })).toHaveFocus();
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));

    expect(await screen.findByText('"Smoke test 2524" was removed.')).toBeInTheDocument();
    expect(url?.searchParams.get("row_version")).toBe("1");
    await waitFor(() => expect(titlesIn("Post-deployment")).toEqual([]));
    expect(
      within(section("Post-deployment")).getByText("No post-deployment steps yet."),
    ).toBeInTheDocument();
  });

  it("removing a Deploy step says where the component stops going", async () => {
    const emailEntry = {
      id: "e-email",
      component: {
        id: "c-email",
        name: "Email Service",
        deployment_method: "bamboo" as const,
        is_active: true,
      },
      added_by: lee,
      added_at: "2026-11-20T10:00:00Z",
      all_destinations: true,
      destinations: [] as { id: string; name: string; code: string }[],
    };
    let rel = release({ components: [emailEntry] });
    const state = serve(admin);
    server.use(
      http.get(BASE, () => HttpResponse.json(rel)),
      http.delete(`${BASE}/runbook/steps/AU-email`, () => {
        state.runbook.destinations[0].phases.deployment =
          state.runbook.destinations[0].phases.deployment.filter(
            (s) => s.id !== "AU-email",
          );
        // The server narrows the entry to the destinations it still deploys to.
        rel = release({
          components: [
            {
              ...emailEntry,
              all_destinations: false,
              destinations: [
                { id: "rd-eu", name: "Europe", code: "EU" },
                { id: "rd-us", name: "United States", code: "US" },
              ],
            },
          ],
        });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Deploy Email Service",
    });
    await editRunbook();

    await userEvent.click(
      screen.getByRole("button", { name: "Remove Deploy Email Service" }),
    );
    const strip = screen.getByRole("group", { name: "Remove Deploy Email Service" });
    expect(strip).toHaveTextContent(
      'Remove "Deploy Email Service" from Australia? Email Service will no longer go to Australia.',
    );
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(titlesIn("Deployment")).toEqual(["Update IIS config", "Restart workers"]),
    );

    // The Overview's entry follows the narrowed scope.
    await userEvent.click(screen.getByRole("tab", { name: "Overview" }));
    const overview = screen.getByRole("tabpanel", { name: "Overview" });
    await waitFor(() =>
      expect(overview.querySelector(".entry-meta")?.textContent).toMatch(/ · EU, US$/),
    );
  });

  it("reorders within a phase by keyboard", async () => {
    stackRowsVertically();
    const state = serve(admin);
    const orders: unknown[] = [];
    server.use(
      http.post(`${BASE}/runbook/order`, async ({ request }) => {
        orders.push(await request.json());
        const pre = state.runbook.destinations[0].phases.pre_deployment;
        state.runbook.destinations[0].phases.pre_deployment = [pre[1], pre[0]];
        return HttpResponse.json(state.runbook.destinations[0]);
      }),
    );
    renderPage();
    await openRunbook();
    await editRunbook();
    const handle = await within(destinationPanel()).findByRole("button", {
      name: "Reorder Backup current code",
    });
    handle.focus();

    await userEvent.keyboard("[Space]");
    expect(await screen.findByText("Picked up Backup current code.")).toBeInTheDocument();
    await userEvent.keyboard("[ArrowDown]");
    expect(
      await screen.findByText("Backup current code moved after Tag release 2524."),
    ).toBeInTheDocument();
    await userEvent.keyboard("[Space]");
    expect(await screen.findByText("Backup current code dropped.")).toBeInTheDocument();

    expect(await screen.findByText("Order saved.")).toBeInTheDocument();
    expect(orders).toEqual([
      {
        release_destination_id: "rd-au",
        phase: "pre_deployment",
        ids: ["AU-tag", "AU-backup"],
        expected_ids: ["AU-backup", "AU-tag"],
      },
    ]);
    expect(titlesIn("Pre-deployment")).toEqual([
      "Tag release 2524",
      "Backup current code",
    ]);
    expect(titlesIn("Deployment")).toEqual([
      "Deploy Email Service",
      "Update IIS config",
      "Restart workers",
    ]);
    for (const text of screen.getAllByText(/Backup current code/)) {
      expect(text.textContent).not.toMatch(/position|\bof \d/i);
    }
  });

  it("contributor sees edit controls only on their own ad hoc steps", async () => {
    serve(contributor);
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", { name: "Update IIS config" });
    await editRunbook();

    const panel = within(destinationPanel());
    expect(panel.queryByRole("button", { name: /^Reorder / })).toBeNull();
    expect(panel.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
    expect(
      within(rowOf("Update IIS config")).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
    expect(
      within(rowOf("Update IIS config")).getByRole("button", {
        name: "Remove Update IIS config",
      }),
    ).toBeInTheDocument();
    for (const title of [
      "Backup current code",
      "Deploy Email Service",
      "Restart workers",
    ]) {
      expect(within(rowOf(title)).queryByRole("button")).toBeNull();
    }
    // Contributors may still add their own steps.
    expect(
      within(section("Deployment")).getByRole("button", { name: "Add step" }),
    ).toBeInTheDocument();
  });

  it("read-only release shows no controls", async () => {
    serve(admin, { rel: release({ status: "completed" }) });
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });

    const panel = within(destinationPanel());
    expect(titlesIn("Deployment")).toHaveLength(3);
    expect(panel.queryByRole("button", { name: /^(Reorder|Remove) / })).toBeNull();
    expect(panel.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(panel.queryByRole("button", { name: "Add step" })).toBeNull();
    // Switching destinations is reading, so it stays.
    expect(screen.getByRole("tablist", { name: "Destinations" })).toBeInTheDocument();
  });

  it("no destinations shows the empty state", async () => {
    serve(admin, { rel: release({ destinations: [] }), runbook: { destinations: [] } });
    renderPage();
    const panel = await openRunbook();

    expect(await within(panel).findByText("No runbooks yet.")).toBeInTheDocument();
    expect(
      within(panel).getByText(
        "Add a destination on the Overview tab to build its runbook.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Destinations" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Add step" })).toBeNull();
  });
});

describe("Runbook edit mode", () => {
  const reader = { ...meFixture, role: "reader", permissions: ["view"] };

  function expectNoStepControls() {
    const panel = within(destinationPanel());
    expect(panel.queryAllByRole("button", { name: /^(Reorder|Remove) / })).toEqual([]);
    expect(panel.queryAllByRole("button", { name: "Edit" })).toEqual([]);
    expect(panel.queryAllByRole("button", { name: "Add step" })).toEqual([]);
  }

  it("shows steps only until Edit runbook, per destination", async () => {
    serve(admin);
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });

    // Steps read in full at rest: title, source line, instructions.
    expect(rowOf("Update IIS config")).toHaveTextContent("Added by Cara Contributor");
    expect(rowOf("Update IIS config")).toHaveTextContent("Raise the upload limit.");
    expectNoStepControls();

    const toggle = within(destinationPanel()).getByRole("button", {
      name: "Edit runbook",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(destinationPanel()).toContainElement(
      document.getElementById(toggle.getAttribute("aria-controls")!),
    );
    await userEvent.click(toggle);
    expect(toggle).toHaveAccessibleName("Done editing runbook");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    const panel = within(destinationPanel());
    expect(panel.getAllByRole("button", { name: /^Reorder / })).toHaveLength(6);
    expect(panel.getAllByRole("button", { name: "Edit" })).toHaveLength(6);
    expect(panel.getAllByRole("button", { name: /^Remove / })).toHaveLength(6);
    expect(
      within(section("Deployment")).getByRole("button", { name: "Add step" }),
    ).toBeInTheDocument();

    // Edit mode belongs to one destination.
    await userEvent.click(screen.getByRole("tab", { name: /Europe/ }));
    expectNoStepControls();
    expect(
      within(destinationPanel()).getByRole("button", { name: "Edit runbook" }),
    ).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByRole("tab", { name: /Australia/ }));

    await userEvent.click(toggle);
    expect(toggle).toHaveAccessibleName("Edit runbook");
    expect(toggle).toHaveFocus();
    expectNoStepControls();
  });

  it("Done closes the open form and waits while it has unsaved changes", async () => {
    serve(admin);
    renderPage();
    await openRunbook();
    const toggle = await within(destinationPanel()).findByRole("button", {
      name: "Edit runbook",
    });
    await userEvent.click(toggle);
    await userEvent.click(
      within(section("Deployment")).getByRole("button", { name: "Add step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    await userEvent.type(within(form).getByLabelText("Title"), "Recycle");

    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(toggle);
    expect(screen.getByRole("form", { name: "Add step" })).toBeInTheDocument();

    // Another destination at rest shows no caption: it has nothing held to explain.
    await userEvent.click(screen.getByRole("tab", { name: /Europe/ }));
    expect(
      within(destinationPanel()).queryByText("Save or cancel your changes first."),
    ).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: /Australia/ }));

    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(toggle).not.toHaveAttribute("aria-disabled", "true");
    // An untouched form closes with Done.
    await userEvent.click(
      within(rowOf("Smoke test 2524")).getByRole("button", { name: "Edit" }),
    );
    expect(
      screen.getByRole("form", { name: "Edit Smoke test 2524" }),
    ).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(screen.queryByRole("form")).toBeNull();
    expect(toggle).toHaveFocus();
    expectNoStepControls();
  });

  it("shows Edit runbook only to people who can change the runbook", async () => {
    serve(contributor);
    const first = renderPage();
    await openRunbook();
    expect(
      await within(destinationPanel()).findByRole("button", { name: "Edit runbook" }),
    ).toBeInTheDocument();
    first.unmount();

    serve(reader);
    const second = renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });
    expect(screen.queryByRole("button", { name: /runbook/ })).toBeNull();
    second.unmount();

    serve(admin, { rel: release({ status: "cancelled" }) });
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });
    expect(screen.queryByRole("button", { name: /runbook/ })).toBeNull();
  });
});
