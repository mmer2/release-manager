import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { formatStepStamp } from "../app/format";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { RUNBOOK_PHASES } from "./api";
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
    pipeline_url: "",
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
    notes_updated: null,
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
          component: {
            id: "e-email",
            name: "Email Service",
            deployment_method: "bamboo",
          },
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
  branch: "2524",
  status: "planning",
  summary_md: "",
  pull_requests: [],
  components: [],
  destinations: [AU, EU, US],
  status_reason: null,
  created_at: "2026-11-18T09:00:00Z",
  created_by: devAdmin,
  owner: devAdmin,
  updated_at: "2026-11-18T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  merge_check: "off",
  pr_detection: { enabled: false, repos: [], limit_reached: false },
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
  const state = { runbook, rel, gets: 0, releaseGets: 0 };
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get(BASE, () => {
      state.releaseGets += 1;
      return HttpResponse.json(state.rel);
    }),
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
    // Each tab is the destination's code and its progress; nothing has started yet.
    expect(tabs.map((t) => t.textContent)).toEqual(["AU—", "EU—", "US—"]);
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
        component: { id: "e-pdf", name: "PDF Service", deployment_method: "bamboo" },
      }),
    );
    serve(admin, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", {
      name: "Backup current code",
    });

    // Template steps and Deploy steps that still name their component carry no source line.
    expect(rowOf("Backup current code")).not.toHaveTextContent("From the template");
    expect(rowOf("Deploy Email Service")).not.toHaveTextContent("From the components");
    expect(rowOf("Deploy Email Service")).not.toHaveTextContent("Deploys");
    // A renamed Deploy step still says which component it deploys; ad hoc steps say nothing.
    expect(rowOf("Ship the PDF renderer")).toHaveTextContent("Deploys PDF Service");
    expect(rowOf("Update IIS config")).not.toHaveTextContent("Added by");
    expect(rowOf("Restart workers")).not.toHaveTextContent("Added by");
    expect(rowOf("Restart workers").querySelector(".step-meta")).toBeNull();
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
    expect(within(form).queryByLabelText("Notes")).toBeNull();
    await userEvent.type(within(form).getByLabelText("Title"), "Recycle app pool");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText('"Recycle app pool" was added.')).toBeInTheDocument();
    expect(body).toEqual({
      title: "Recycle app pool",
      instructions_md: "",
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
    // Notes are written on the night, not when the step is set up.
    expect(
      within(screen.getByRole("form", { name: /^Edit/ })).queryByLabelText("Notes"),
    ).toBeNull();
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
        team: "",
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

    // Steps read in full at rest: title and instructions.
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

describe("Runbook execution", () => {
  type StatusBody = components["schemas"]["StepStatusRequest"];
  type Stamp = components["schemas"]["StampOut"];

  const ops = { ...admin, permissions: [...admin.permissions, "update_steps"] };
  const opsContributor = {
    ...contributor,
    permissions: [...contributor.permissions, "update_steps"],
  };
  const reader = { ...meFixture, role: "reader", permissions: ["view"] };
  const SAM_ID = "9a9a9a9a-3333-4c22-9a33-aaaabbbbcccc";
  const sam = person(SAM_ID, "Sam Ops");
  const NOW = "2026-12-05T21:42:00Z";
  const EARLIER = "2026-12-05T21:30:00Z";
  const at = (when: string, by = sam): Stamp => ({ at: when, by });
  const clock = (iso: string) => formatStepStamp(iso);

  /** Steps can be recorded once a release is marked ready, so the night starts there. */
  const serveReady = (me: object, options: Parameters<typeof serve>[1] = {}) =>
    serve(me, { rel: release({ status: "ready" }), ...options });

  function findStep(runbook: Runbook, id: string) {
    for (const rd of runbook.destinations) {
      for (const phase of RUNBOOK_PHASES) {
        const found = rd.phases[phase].find((s) => s.id === id);
        if (found) return { rd, step: found };
      }
    }
    return null;
  }

  /** Recomputes a destination's progress the way the server does. */
  function progressOf(rd: RunbookDestination) {
    const steps = RUNBOOK_PHASES.flatMap((p) => rd.phases[p]);
    const done = steps.filter((s) => s.status === "done" || s.status === "skipped");
    rd.done_count = done.length;
    rd.total_count = steps.length;
    rd.status = steps.some((s) => s.status === "failed")
      ? "failed_attention"
      : steps.length > 0 && done.length === steps.length
        ? "completed"
        : steps.some((s) => s.has_started)
          ? "in_progress"
          : "not_started";
    return {
      id: rd.id,
      status: rd.status,
      done_count: rd.done_count,
      total_count: rd.total_count,
      started_at: rd.started_at,
      completed_at: rd.completed_at,
    };
  }

  /** Applies status changes to the served runbook, stamping them as `actor` at NOW. */
  function serveStatus(state: { runbook: Runbook; rel: Release }, actor = devAdmin) {
    const bodies: StatusBody[] = [];
    server.use(
      http.post(`${BASE}/runbook/steps/:id/status`, async ({ params, request }) => {
        const body = (await request.json()) as StatusBody;
        bodies.push(body);
        const found = findStep(state.runbook, `${params.id}`);
        if (!found) return HttpResponse.json({}, { status: 404 });
        const { rd, step: s } = found;
        if (body.from !== s.status) {
          return HttpResponse.json(
            {
              error: {
                code: "stale_row_version",
                message: "This step just changed. Showing the latest.",
              },
            },
            { status: 409 },
          );
        }
        const needsReason = body.to === "skipped" || body.to === "failed";
        if (needsReason && !body.reason?.trim()) {
          return HttpResponse.json(
            {
              error: {
                code: "validation_error",
                message: "Check the highlighted fields.",
                fields: [
                  { field: "reason", message: "Give a reason (up to 500 characters)." },
                ],
              },
            },
            { status: 422 },
          );
        }
        const stamp = at(NOW, actor);
        if (body.to === "not_started") {
          s.started = null;
          s.completed = null;
          s.status_reason = null;
        } else {
          s.started ??= stamp;
          s.completed = body.to === "done" || body.to === "skipped" ? stamp : null;
          s.status_reason = needsReason ? body.reason!.trim() : null;
        }
        if (body.to === "failed") {
          s.last_failed = stamp;
          s.last_failure_reason = s.status_reason;
        }
        s.status = body.to;
        s.has_started = s.status !== "not_started" || s.last_failed !== null;
        state.rel = { ...state.rel, status: "in_progress" };
        return HttpResponse.json({
          step: s,
          destination: progressOf(rd),
          release: { status: "in_progress", row_version: state.rel.row_version },
        });
      }),
    );
    return bodies;
  }

  async function ready(title = "Backup current code") {
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", { name: title });
  }

  /** Opens a row's More actions and returns the region holding them. */
  async function more(title: string) {
    await userEvent.click(
      within(rowOf(title)).getByRole("button", { name: `More actions for ${title}` }),
    );
    return within(
      within(rowOf(title)).getByRole("group", { name: `More actions for ${title}` }),
    );
  }

  it("one click Done on a not-started step", async () => {
    const state = serveReady(ops);
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    const row = rowOf("Backup current code");
    expect(row).toHaveTextContent("Not started");
    await userEvent.click(
      within(row).getByRole("button", { name: "Done: Backup current code" }),
    );

    expect(bodies).toEqual([{ from: "not_started", to: "done" }]);
    await waitFor(() =>
      expect(rowOf("Backup current code")).toHaveTextContent(
        `Done ${clock(NOW)} · Dev Admin`,
      ),
    );
    // A finished step has nothing left to do in one click.
    expect(
      within(rowOf("Backup current code")).queryByRole("button", {
        name: "Done: Backup current code",
      }),
    ).toBeNull();
    // Focus moves on to the next step still to do.
    expect(
      within(rowOf("Tag release 2524")).getByRole("button", {
        name: "Done: Tag release 2524",
      }),
    ).toHaveFocus();
    // The response's progress and release status land without refetching the runbook; the
    // release is fetched again for what the server derives from it (can_complete).
    expect(screen.getByRole("tab", { name: /Australia/ })).toHaveTextContent("1/6");
    expect(
      screen.getByText("In progress", { selector: ".release-status" }),
    ).toBeVisible();
    expect(state.gets).toBe(1);
    await waitFor(() => expect(state.releaseGets).toBe(2));
  });

  it("says a tick out loud without drawing a line above the runbook", async () => {
    const state = serveReady(ops);
    serveStatus(state);
    renderPage();
    await ready();

    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "Done: Backup current code",
      }),
    );

    const spoken = await screen.findByText("Backup current code: Done.");
    expect(spoken).toHaveAttribute("role", "status");
    expect(spoken).toHaveClass("sr-only");
    // The page's visible notice sits above the tabs: filling it (and clearing it on the next
    // tick) moves every step on the page under the pointer. The row's status line says it.
    for (const line of document.querySelectorAll(".notice")) {
      expect(line).toBeEmptyDOMElement();
    }
  });

  it("hands focus on scrolling only as far as the next Done", async () => {
    const state = serveReady(ops);
    serveStatus(state);
    renderPage();
    await ready();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");

    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "Done: Backup current code",
      }),
    );

    const next = within(rowOf("Tag release 2524")).getByRole("button", {
      name: "Done: Tag release 2524",
    });
    await waitFor(() => expect(next).toHaveFocus());
    // A bare focus() centres an off-screen target, leaping the page half a screen under the
    // pointer; the nearest edge is enough to keep a keyboard user's place in view.
    const handoff = focus.mock.contexts.indexOf(next);
    expect(focus.mock.calls[handoff]).toEqual([{ preventScroll: true }]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(next);
  });

  it("frees the row as soon as the change lands, without waiting for the release refetch", async () => {
    const state = serveReady(ops);
    serveStatus(state);
    let releaseAnswer: (() => void) | undefined;
    server.use(
      http.get(BASE, async () => {
        state.releaseGets += 1;
        if (state.releaseGets > 1) await new Promise<void>((r) => (releaseAnswer = r));
        return HttpResponse.json(state.rel);
      }),
    );
    renderPage();
    await ready();

    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "Done: Backup current code",
      }),
    );
    await waitFor(() => expect(releaseAnswer).toBeDefined());
    // The release (for can_complete) is still on its way; the row is already the person's again.
    await waitFor(() =>
      expect(
        within(rowOf("Backup current code")).getByRole("button", {
          name: "More actions for Backup current code",
        }),
      ).toHaveAttribute("aria-disabled", "false"),
    );
    expect(rowOf("Backup current code")).toHaveTextContent(
      `Done ${clock(NOW)} · Dev Admin`,
    );
    releaseAnswer!();
  });

  it("ticks down a destination from the keyboard, one Enter per step", async () => {
    const au = runbookFor(AU);
    // Already finished steps are passed over: focus goes to the next one still to do.
    Object.assign(au.phases.deployment[0], {
      status: "done",
      started: at(EARLIER),
      completed: at(EARLIER),
      has_started: true,
    });
    const state = serveReady(ops, {
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    within(rowOf("Tag release 2524"))
      .getByRole("button", { name: "Done: Tag release 2524" })
      .focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        within(rowOf("Update IIS config")).getByRole("button", {
          name: "Done: Update IIS config",
        }),
      ).toHaveFocus(),
    );
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        within(rowOf("Restart workers")).getByRole("button", {
          name: "Done: Restart workers",
        }),
      ).toHaveFocus(),
    );
    expect(bodies.map((b) => b.to)).toEqual(["done", "done"]);

    // The last step to do has no next Done in its destination; its own More keeps focus.
    within(rowOf("Smoke test 2524"))
      .getByRole("button", { name: "Done: Smoke test 2524" })
      .focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        within(rowOf("Smoke test 2524")).getByRole("button", {
          name: "More actions for Smoke test 2524",
        }),
      ).toHaveFocus(),
    );
  });

  it("a held Enter does not tick down the list", async () => {
    serveReady(ops);
    renderPage();
    await ready();
    const row = rowOf("Backup current code");
    for (const name of ["Done: Backup current code", "Start: Backup current code"]) {
      const button = within(row).getByRole("button", { name });
      // A key repeat is refused before it can activate the button; the first press is not.
      expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    }
  });

  it("Start then Done", async () => {
    const state = serveReady(ops);
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "Start: Backup current code",
      }),
    );
    await waitFor(() =>
      expect(rowOf("Backup current code")).toHaveTextContent(
        `In progress ${clock(NOW)} · Dev Admin`,
      ),
    );
    const row = rowOf("Backup current code");
    // The row's pill at the right says it too, drawn once for the eye.
    expect(row.querySelector(".step-pill")).toHaveTextContent(/^In progress$/);
    expect(
      within(row).queryByRole("button", { name: "Start: Backup current code" }),
    ).toBeNull();
    expect(
      within(row).getByRole("button", { name: "Done: Backup current code" }),
    ).toHaveFocus();

    await userEvent.click(
      within(row).getByRole("button", { name: "Done: Backup current code" }),
    );
    expect(bodies).toEqual([
      { from: "not_started", to: "in_progress" },
      { from: "in_progress", to: "done" },
    ]);
    await waitFor(() => expect(row).toHaveTextContent(`Done ${clock(NOW)} · Dev Admin`));
    expect(row.querySelector(".step-pill")).toHaveTextContent(/^Done$/);
  });

  it("Skip and Fail ask for a reason inline", async () => {
    const state = serveReady(ops);
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    await userEvent.click(
      (await more("Backup current code")).getByRole("button", { name: "Skip" }),
    );
    const form = within(rowOf("Backup current code")).getByRole("form", {
      name: "Skip Backup current code",
    });
    const reason = within(form).getByLabelText("Reason");
    expect(reason).toHaveFocus();
    await userEvent.click(within(form).getByRole("button", { name: "Skip step" }));
    expect(reason).toHaveAccessibleDescription(
      expect.stringContaining("Give a reason (up to 500 characters)."),
    );
    expect(bodies).toEqual([]);

    await userEvent.type(reason, "Backups run nightly now");
    await userEvent.click(within(form).getByRole("button", { name: "Skip step" }));
    expect(bodies).toEqual([
      { from: "not_started", to: "skipped", reason: "Backups run nightly now" },
    ]);
    await waitFor(() =>
      expect(rowOf("Backup current code")).toHaveTextContent(
        `Skipped ${clock(NOW)} · Dev Admin`,
      ),
    );
    expect(rowOf("Backup current code")).toHaveTextContent("Backups run nightly now");
    expect(screen.queryByRole("form", { name: "Skip Backup current code" })).toBeNull();

    await userEvent.click(
      (await more("Tag release 2524")).getByRole("button", { name: "Fail" }),
    );
    const fail = screen.getByRole("form", { name: "Fail Tag release 2524" });
    await userEvent.type(within(fail).getByLabelText("Reason"), "403 from API");
    await userEvent.click(within(fail).getByRole("button", { name: "Mark failed" }));
    await waitFor(() =>
      expect(rowOf("Tag release 2524")).toHaveTextContent(
        `Failed ${clock(NOW)} · Dev Admin`,
      ),
    );
    expect(rowOf("Tag release 2524")).toHaveTextContent("403 from API");
    expect(bodies[1]).toEqual({
      from: "not_started",
      to: "failed",
      reason: "403 from API",
    });

    // Escape answers the form the safe way.
    await userEvent.click(
      (await more("Smoke test 2524")).getByRole("button", { name: "Skip" }),
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("form", { name: "Skip Smoke test 2524" })).toBeNull();
  });

  it('failed row offers Retry and Done and keeps "failed earlier, resolved" after', async () => {
    const au = runbookFor(AU);
    const failed = (extra: Partial<Step>): Partial<Step> => ({
      status: "failed",
      status_reason: "403 from API",
      started: at(EARLIER),
      last_failed: at(EARLIER),
      last_failure_reason: "403 from API",
      has_started: true,
      ...extra,
    });
    Object.assign(au.phases.pre_deployment[0], failed({}));
    Object.assign(au.phases.pre_deployment[1], failed({}));
    const state = serveReady(ops, {
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    const row = rowOf("Backup current code");
    expect(row).toHaveTextContent(`Failed ${clock(EARLIER)} · Sam Ops`);
    expect(row).toHaveTextContent("403 from API");
    expect(
      within(row)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual([
      "Retry: Backup current code",
      "Done: Backup current code",
      "More actions for Backup current code",
    ]);

    await userEvent.click(
      within(row).getByRole("button", { name: "Done: Backup current code" }),
    );
    expect(bodies).toEqual([{ from: "failed", to: "done" }]);
    await waitFor(() =>
      expect(row).toHaveTextContent(
        `Done ${clock(NOW)} · Dev Admin · failed earlier, resolved`,
      ),
    );

    await userEvent.click(
      within(rowOf("Tag release 2524")).getByRole("button", {
        name: "Retry: Tag release 2524",
      }),
    );
    expect(bodies[1]).toEqual({ from: "failed", to: "in_progress" });
    await waitFor(() =>
      expect(rowOf("Tag release 2524")).toHaveTextContent(
        `In progress ${clock(EARLIER)} · Sam Ops · failed earlier, resolved`,
      ),
    );
  });

  it("Undo uses the undo target", async () => {
    const au = runbookFor(AU);
    const [backup, tag] = au.phases.pre_deployment;
    const [email, iis] = au.phases.deployment;
    // Started, then finished later: back to in progress.
    Object.assign(backup, {
      status: "done",
      started: at(EARLIER),
      completed: at(NOW),
      has_started: true,
    });
    // Done in one click: back to the start.
    Object.assign(tag, {
      status: "skipped",
      status_reason: "Tagged by CI",
      started: at(NOW),
      completed: at(NOW),
      has_started: true,
    });
    Object.assign(email, { status: "in_progress", started: at(NOW), has_started: true });
    Object.assign(iis, {
      status: "failed",
      status_reason: "Locked",
      started: at(NOW),
      last_failed: at(NOW),
      last_failure_reason: "Locked",
      has_started: true,
    });
    const state = serveReady(ops, {
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    const bodies = serveStatus(state);
    renderPage();
    await ready();

    const undo = async (title: string) =>
      userEvent.click((await more(title)).getByRole("button", { name: /^Undo/ }));
    await undo("Backup current code");
    await undo("Tag release 2524");
    await undo("Deploy Email Service");
    expect(bodies).toEqual([
      { from: "done", to: "in_progress" },
      { from: "skipped", to: "not_started" },
      { from: "in_progress", to: "not_started" },
    ]);
    // A failed step can't go back to the start (Retry is its way back), so it has no Undo.
    expect(
      (await more("Update IIS config")).queryByRole("button", { name: /^Undo/ }),
    ).toBeNull();
    // Nothing to undo before a step starts.
    expect(
      (await more("Restart workers")).queryByRole("button", { name: /^Undo/ }),
    ).toBeNull();
  });

  it('conflict shows "This step just changed. Showing the latest."', async () => {
    const state = serveReady(ops);
    serveStatus(state);
    renderPage();
    await ready();
    // Someone else finished it after this page loaded.
    Object.assign(state.runbook.destinations[0].phases.pre_deployment[0], {
      status: "done",
      started: at(EARLIER),
      completed: at(EARLIER),
      has_started: true,
    });

    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "Done: Backup current code",
      }),
    );
    const conflict = await within(rowOf("Backup current code")).findByRole("alert");
    expect(conflict).toHaveTextContent("This step just changed. Showing the latest.");
    // Not a failure: it reads in the quiet ink-on-stone strip, not the danger one.
    expect(conflict).toHaveClass("step-alert-changed");
    // The pressed button may be gone with the latest; More is there in every state.
    expect(
      within(rowOf("Backup current code")).getByRole("button", {
        name: "More actions for Backup current code",
      }),
    ).toHaveFocus();
    await waitFor(() =>
      expect(rowOf("Backup current code")).toHaveTextContent(
        `Done ${clock(EARLIER)} · Sam Ops`,
      ),
    );
    expect(state.gets).toBeGreaterThan(1);
  });

  it("keeps a typed reason across a refetch", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const state = serveReady(ops);
      renderPage();
      await openRunbook();
      await within(destinationPanel()).findByRole("heading", {
        name: "Backup current code",
      });

      await user.click(
        within(rowOf("Backup current code")).getByRole("button", {
          name: "More actions for Backup current code",
        }),
      );
      await user.click(
        within(rowOf("Backup current code")).getByRole("button", { name: "Skip" }),
      );
      const reason = within(rowOf("Backup current code")).getByLabelText("Reason");
      await user.type(reason, "Half a reas");

      // Another step changes elsewhere; the poll brings it in.
      Object.assign(state.runbook.destinations[0].phases.pre_deployment[1], {
        status: "done",
        started: at(NOW),
        completed: at(NOW),
        has_started: true,
      });
      const before = state.gets;
      await vi.advanceTimersByTimeAsync(5_000);
      await waitFor(() => expect(state.gets).toBeGreaterThan(before));
      await waitFor(() =>
        expect(rowOf("Tag release 2524")).toHaveTextContent(
          `Done ${clock(NOW)} · Sam Ops`,
        ),
      );

      const after = within(rowOf("Backup current code")).getByLabelText("Reason");
      expect(after).toHaveValue("Half a reas");
      expect(after).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the refusal on screen when the release locks under an open reason", async () => {
    const state = serveReady(opsContributor, { rel: release({ status: "in_progress" }) });
    server.use(
      http.post(`${BASE}/runbook/steps/:id/status`, () => {
        // Someone marked the release complete while the reason was being typed.
        state.rel = { ...state.rel, status: "completed" };
        return HttpResponse.json(
          {
            error: {
              code: "release_read_only",
              message: "This release is completed, so it can't be changed.",
            },
          },
          { status: 409 },
        );
      }),
    );
    renderPage();
    await ready();

    await userEvent.click(
      (await more("Backup current code")).getByRole("button", { name: "Skip" }),
    );
    await userEvent.type(
      within(rowOf("Backup current code")).getByLabelText("Reason"),
      "Backups run nightly now",
    );
    await userEvent.click(
      within(rowOf("Backup current code")).getByRole("button", { name: "Skip step" }),
    );

    // The refetch takes the row's actions away; the server's answer stays to say why.
    await waitFor(() =>
      expect(
        within(rowOf("Backup current code")).queryByRole("button", {
          name: "More actions for Backup current code",
        }),
      ).toBeNull(),
    );
    const refusal = within(rowOf("Backup current code")).getByRole("alert");
    expect(refusal).toHaveTextContent(
      "This release is completed, so it can't be changed.",
    );
    // A real refusal keeps the danger strip.
    expect(refusal).not.toHaveClass("step-alert-changed");
  });

  it("contributor edits notes on a template step", async () => {
    const state = serveReady(opsContributor);
    let body: unknown;
    server.use(
      http.patch(`${BASE}/runbook/steps/AU-backup/notes`, async ({ request }) => {
        body = await request.json();
        const s = state.runbook.destinations[0].phases.pre_deployment[0];
        s.notes_md = (body as { notes_md: string }).notes_md;
        s.row_version = 2;
        return HttpResponse.json(s);
      }),
    );
    renderPage();
    await ready();

    // Notes are open to anyone running the release, whatever the step's source.
    await userEvent.click(
      (await more("Backup current code")).getByRole("button", { name: "Add notes" }),
    );
    const form = screen.getByRole("form", { name: "Notes for Backup current code" });
    await userEvent.type(within(form).getByLabelText("Notes"), "Share was slow");
    await userEvent.click(within(form).getByRole("button", { name: "Save notes" }));

    expect(body).toEqual({ notes_md: "Share was slow", row_version: 1 });
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Notes for Backup current code" }),
      ).toBeNull(),
    );
    // The row's note icon confirms the save; the line above the tabs would move the runbook.
    expect(
      await within(rowOf("Backup current code")).findByRole("button", {
        name: "Notes for Backup current code",
      }),
    ).toBeInTheDocument();
    const spoken = await screen.findByText("Notes saved for Backup current code.");
    expect(spoken).toHaveAttribute("role", "status");
    expect(spoken).toHaveClass("sr-only");
    for (const line of document.querySelectorAll(".notice")) {
      expect(line).toBeEmptyDOMElement();
    }
    // Structure stays theirs only for their own ad hoc steps.
    expect(
      within(rowOf("Backup current code")).queryByRole("button", { name: "Edit" }),
    ).toBeNull();
  });

  it("reader sees who but no actions", async () => {
    const au = runbookFor(AU);
    Object.assign(au.phases.pre_deployment[0], {
      status: "done",
      started: at(EARLIER),
      completed: at(NOW),
      has_started: true,
    });
    serveReady(reader, {
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    renderPage();
    await ready();

    expect(rowOf("Backup current code")).toHaveTextContent(
      `Done ${clock(NOW)} · Sam Ops`,
    );
    expect(rowOf("Tag release 2524")).toHaveTextContent("Not started");
    for (const row of within(destinationPanel()).getAllByRole("listitem")) {
      // Showing a finished step's instructions only reveals text, so readers get it too.
      const acts = within(row)
        .queryAllByRole("button")
        .filter((b) => !/^(Show|Hide) instructions$/.test(b.textContent ?? ""));
      expect(acts).toEqual([]);
    }
  });

  it("holds the actions' width on every row that can act, so the pills form one column", async () => {
    serveReady(ops, { rel: release({ status: "in_progress" }) });
    renderPage();
    await ready();
    const rows = () => within(destinationPanel()).getAllByRole("listitem");
    for (const row of rows()) {
      expect(
        row.querySelector(".step-end > .step-pill + .step-actions-reserved"),
      ).not.toBeNull();
    }

    await editRunbook();
    for (const row of rows()) {
      expect(
        row.querySelector(".step-end > .step-pill + .step-actions-reserved"),
      ).not.toBeNull();
    }
  });

  it("gives a reader's rows the pill and no action cell", async () => {
    serveReady(reader);
    renderPage();
    await ready();
    for (const row of within(destinationPanel()).getAllByRole("listitem")) {
      expect(row.querySelector(".step-pill")).not.toBeNull();
      expect(row.querySelector(".step-actions")).toBeNull();
    }
  });

  it("offers Add notes in More, or Edit notes once a step has notes", async () => {
    const au = runbookFor(AU);
    au.phases.pre_deployment[1].notes_md = "Pushed by CI";
    serveReady(ops, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await ready();
    // Notes are written from More, so a row carries no notes link of its own.
    expect(
      within(rowOf("Backup current code")).queryByRole("button", { name: "Add notes" }),
    ).toBeNull();
    expect(
      (await more("Backup current code")).getByRole("button", { name: "Add notes" }),
    ).toBeInTheDocument();
    await userEvent.click(
      (await more("Tag release 2524")).getByRole("button", { name: "Edit notes" }),
    );
    expect(
      screen.getByRole("form", { name: "Notes for Tag release 2524" }),
    ).toBeInTheDocument();
  });

  it("everyone can read a step's notes on the night, even on a locked release", async () => {
    const au = runbookFor(AU);
    au.phases.pre_deployment[0].notes_md = "Share is **slow** after 21:00.";
    au.phases.pre_deployment[0].notes_updated = at(NOW);
    serveReady(reader, {
      rel: release({ status: "completed" }),
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    renderPage();
    await ready();

    const row = rowOf("Backup current code");
    const icon = within(row).getByRole("button", {
      name: "Notes for Backup current code",
    });
    // Behind the icon, not spelled out in the row.
    expect(row).not.toHaveTextContent("Share is slow");
    expect(icon).toHaveAttribute("aria-expanded", "false");

    // Hover reads them; leaving puts them away.
    await userEvent.hover(icon);
    const card = await screen.findByRole("group", { name: /^Notes/ });
    expect(card).toHaveAccessibleName(`Notes · Sam Ops · ${clock(NOW)}`);
    expect(within(card).getByText("slow").tagName).toBe("STRONG");
    await userEvent.unhover(icon);
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: /^Notes/ })).toBeNull(),
    );

    // A click keeps them open; Escape closes them.
    await userEvent.click(icon);
    expect(icon).toHaveAttribute("aria-expanded", "true");
    await userEvent.unhover(icon);
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.getByRole("group", { name: /^Notes/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: /^Notes/ })).toBeNull(),
    );

    // A step without notes has no icon.
    expect(
      within(rowOf("Tag release 2524")).queryByRole("button", { name: /^Notes for/ }),
    ).toBeNull();
  });

  it("keeps a focused note open while tabbing into its links, and hands focus back on Escape", async () => {
    const au = runbookFor(AU);
    au.phases.pre_deployment[0].notes_md = "See [the dashboard](https://example.test/d).";
    serveReady(ops, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await ready();
    const icon = within(rowOf("Backup current code")).getByRole("button", {
      name: "Notes for Backup current code",
    });
    icon.focus();
    const card = await screen.findByRole("group", { name: /^Notes/ });

    await userEvent.tab();
    const link = within(card).getByRole("link", { name: "the dashboard" });
    expect(link).toHaveFocus();
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.getByRole("group", { name: /^Notes/ })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: /^Notes/ })).toBeNull(),
    );
    expect(icon).toHaveFocus();
  });

  it("puts a kept-open note away on a second click or a press elsewhere", async () => {
    const au = runbookFor(AU);
    au.phases.pre_deployment[0].notes_md = "Share is slow after 21:00.";
    serveReady(ops, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await ready();
    const icon = within(rowOf("Backup current code")).getByRole("button", {
      name: "Notes for Backup current code",
    });

    await userEvent.click(icon);
    expect(icon).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(icon);
    expect(icon).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(icon);
    expect(icon).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(
      screen.getByRole("heading", { level: 3, name: "Tag release 2524" }),
    );
    await waitFor(() => expect(icon).toHaveAttribute("aria-expanded", "false"));
  });

  it("opens a step's notes from the keyboard, credited plainly when no author was kept", async () => {
    const au = runbookFor(AU);
    au.phases.pre_deployment[0].notes_md = "Written before authors were kept";
    serveReady(ops, { runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] } });
    renderPage();
    await ready();
    within(rowOf("Backup current code"))
      .getByRole("button", { name: "Notes for Backup current code" })
      .focus();
    const card = await screen.findByRole("group", { name: /^Notes/ });
    expect(card).toHaveAccessibleName("Notes");
    expect(card).toHaveTextContent("Written before authors were kept");
  });

  describe("stamp column", () => {
    function stamped() {
      const au = runbookFor(AU);
      Object.assign(au.phases.pre_deployment[0], {
        status: "skipped",
        has_started: true,
        completed: at(NOW),
        status_reason: "Not needed",
      });
      Object.assign(au.phases.pre_deployment[1], {
        status: "done",
        has_started: true,
        started: at(EARLIER),
        completed: at(NOW),
        last_failed: at(EARLIER),
        last_failure_reason: "403 from API",
      });
      return { destinations: [au, runbookFor(EU), runbookFor(US)] };
    }
    const stampOf = (title: string) =>
      rowOf(title).querySelector<HTMLElement>(".step-end .step-stamp");

    it("shows when and who beside the pill, and the reason under the title", async () => {
      serveReady(ops, { runbook: stamped() });
      renderPage();
      await ready();
      const stamp = stampOf("Backup current code");
      expect(stamp).not.toBeNull();
      expect(stamp).toHaveTextContent(`${clock(NOW)} · Sam Ops`);
      expect(stamp).toHaveAttribute("title", `${clock(NOW)} · Sam Ops`);
      expect(stamp).toHaveAttribute("aria-hidden", "true");
      // The stamp comes before the pill, so the times line up down the runbook.
      expect(stamp!.nextElementSibling).toHaveClass("step-pill");
      expect(stamp).not.toHaveTextContent("Not needed");
      const body = rowOf("Backup current code").querySelector(".step-body")!;
      expect(body).toHaveTextContent("Not needed");
      // Still heard once, in place, after the title.
      expect(body).toHaveTextContent(`Skipped ${clock(NOW)} · Sam Ops`);

      const tag = stampOf("Tag release 2524");
      expect(tag).not.toHaveTextContent("resolved");
      expect(rowOf("Tag release 2524").querySelector(".step-body")).toHaveTextContent(
        "failed earlier, resolved",
      );
    });

    it("marks a step not yet started with a dash", async () => {
      serveReady(ops);
      renderPage();
      await ready();
      expect(stampOf("Backup current code")).toHaveTextContent(/^—$/);
    });
  });

  describe("instructions", () => {
    /** AU's runbook with the backup step (which has instructions) set to a status. */
    function withBackup(status: Step["status"]) {
      const au = runbookFor(AU);
      const finished = status === "done" || status === "skipped";
      au.phases.pre_deployment[0] = {
        ...au.phases.pre_deployment[0],
        status,
        has_started: status !== "not_started",
        started: status === "not_started" ? null : at(EARLIER),
        completed: finished ? at(NOW) : null,
        status_reason: status === "skipped" ? "Not needed" : null,
      };
      return { destinations: [au, runbookFor(EU), runbookFor(US)] };
    }

    const backupRow = () => rowOf("Backup current code");

    it("labels a step's instructions", async () => {
      serveReady(ops, { runbook: withBackup("not_started") });
      renderPage();
      await ready();
      const group = within(backupRow()).getByRole("group", { name: "Instructions" });
      expect(within(group).getByText("live").tagName).toBe("STRONG");
      expect(
        within(backupRow()).queryByRole("button", { name: "Show instructions" }),
      ).toBeNull();
    });

    it("shows no instructions group for a step without instructions", async () => {
      serveReady(ops);
      renderPage();
      await ready();
      const row = rowOf("Smoke test 2524");
      expect(within(row).queryByRole("group", { name: "Instructions" })).toBeNull();
      expect(within(row).queryByRole("button", { name: /instructions/ })).toBeNull();
    });

    it("folds a done step's instructions behind Show instructions", async () => {
      serveReady(ops, { runbook: withBackup("done") });
      renderPage();
      await ready();
      expect(
        within(backupRow()).queryByRole("group", { name: "Instructions" }),
      ).toBeNull();
      const show = within(backupRow()).getByRole("button", { name: "Show instructions" });
      expect(show).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(show);
      expect(
        within(backupRow()).getByRole("group", { name: "Instructions" }),
      ).toBeVisible();
      const hide = within(backupRow()).getByRole("button", { name: "Hide instructions" });
      expect(hide).toHaveAttribute("aria-expanded", "true");
      await userEvent.click(hide);
      expect(
        within(backupRow()).queryByRole("group", { name: "Instructions" }),
      ).toBeNull();
    });

    it("folds a skipped step's instructions", async () => {
      serveReady(ops, { runbook: withBackup("skipped") });
      renderPage();
      await ready();
      expect(
        within(backupRow()).queryByRole("group", { name: "Instructions" }),
      ).toBeNull();
      expect(
        within(backupRow()).getByRole("button", { name: "Show instructions" }),
      ).toBeInTheDocument();
    });

    it("keeps instructions open on failed and in-progress steps", async () => {
      for (const status of ["failed", "in_progress"] as const) {
        serveReady(ops, { runbook: withBackup(status) });
        const { unmount } = renderPage();
        await ready();
        expect(
          within(backupRow()).getByRole("group", { name: "Instructions" }),
        ).toBeInTheDocument();
        expect(
          within(backupRow()).queryByRole("button", { name: "Show instructions" }),
        ).toBeNull();
        unmount();
      }
    });

    it("folds again when a step becomes done", async () => {
      // Opened by hand while Done, then undone and done again: the instructions must fold
      // again rather than stay open from the earlier click.
      const state = serveReady(ops, { runbook: withBackup("done") });
      serveStatus(state);
      renderPage();
      await ready();
      await userEvent.click(
        within(backupRow()).getByRole("button", { name: "Show instructions" }),
      );
      expect(
        within(backupRow()).getByRole("group", { name: "Instructions" }),
      ).toBeInTheDocument();

      await userEvent.click(
        (await more("Backup current code")).getByRole("button", { name: /^Undo/ }),
      );
      await waitFor(() =>
        expect(
          within(backupRow()).queryByRole("button", { name: /instructions$/ }),
        ).toBeNull(),
      );
      await userEvent.click(
        within(backupRow()).getByRole("button", { name: "Done: Backup current code" }),
      );
      await waitFor(() =>
        expect(
          within(backupRow()).queryByRole("group", { name: "Instructions" }),
        ).toBeNull(),
      );
      expect(
        within(backupRow()).getByRole("button", { name: "Show instructions" }),
      ).toHaveAttribute("aria-expanded", "false");
    });
  });

  describe("before the release is marked ready", () => {
    const CAPTION = "Steps can be recorded once this release is marked ready.";
    const planning = { rel: release({ status: "planning" }) };
    const refresh = (view: ReturnType<typeof renderPage>) =>
      act(() => view.client.invalidateQueries());
    const rowButton = (title: string, name: string) =>
      within(rowOf(title)).queryByRole("button", { name });
    const doneOn = (title: string) => rowButton(title, `Done: ${title}`);

    it("says so once above the destinations and offers only notes", async () => {
      const state = serve(opsContributor, planning);
      let body: unknown;
      server.use(
        http.patch(`${BASE}/runbook/steps/AU-backup/notes`, async ({ request }) => {
          body = await request.json();
          const s = state.runbook.destinations[0].phases.pre_deployment[0];
          s.notes_md = (body as { notes_md: string }).notes_md;
          return HttpResponse.json(s);
        }),
      );
      renderPage();
      await ready();

      const caption = screen.getByText(CAPTION);
      const tabs = screen.getByRole("tablist", { name: "Destinations" });
      expect(
        caption.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(destinationPanel()).queryAllByRole("button", { name: /^(Start|Done): / }),
      ).toEqual([]);
      // The rows still hold the actions' width, so the pills form one column.
      for (const row of within(destinationPanel()).getAllByRole("listitem"))
        expect(row.querySelector(".step-actions-reserved")).not.toBeNull();

      const choices = await more("Backup current code");
      expect(choices.getAllByRole("button").map((b) => b.textContent)).toEqual([
        "Add notes",
      ]);
      await userEvent.click(choices.getByRole("button", { name: "Add notes" }));
      const form = screen.getByRole("form", { name: "Notes for Backup current code" });
      await userEvent.type(within(form).getByLabelText("Notes"), "Share was slow");
      await userEvent.click(within(form).getByRole("button", { name: "Save notes" }));
      await screen.findByText("Notes saved for Backup current code.");
      expect(body).toEqual({ notes_md: "Share was slow", row_version: 1 });
    });

    it("tells a reader nothing, since they record nothing", async () => {
      serve(reader, planning);
      renderPage();
      await ready();
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument();
      expect(
        rowButton("Tag release 2524", "More actions for Tag release 2524"),
      ).toBeNull();
    });

    it("leaves an empty runbook to its own words", async () => {
      serve(ops, {
        rel: release({ status: "planning", destinations: [] }),
        runbook: { destinations: [] },
      });
      renderPage();
      await openRunbook();
      expect(await screen.findByText("No runbooks yet.")).toBeInTheDocument();
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument();
    });

    it("has no caption once ready, with every action back", async () => {
      serveReady(ops);
      renderPage();
      await ready();
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument();
      expect(rowButton("Tag release 2524", "Start: Tag release 2524")).toBeVisible();
      expect(doneOn("Tag release 2524")).toBeVisible();
      const choices = await more("Tag release 2524");
      expect(choices.getAllByRole("button").map((b) => b.textContent)).toEqual([
        "Skip",
        "Fail",
        "Add notes",
      ]);
    });

    it("picks up ready on refresh", async () => {
      const state = serve(opsContributor, planning);
      const view = renderPage();
      await ready();
      expect(doneOn("Backup current code")).toBeNull();

      state.rel = release({ status: "ready", row_version: 4 });
      await refresh(view);

      await waitFor(() => expect(doneOn("Backup current code")).toBeVisible());
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument();
    });

    it("drops a reason form but keeps a notes draft when the release returns to planning", async () => {
      const state = serveReady(opsContributor);
      const view = renderPage();
      await ready();
      await userEvent.click(
        (await more("Tag release 2524")).getByRole("button", { name: "Add notes" }),
      );
      const notes = screen.getByRole("form", { name: "Notes for Tag release 2524" });
      await userEvent.type(within(notes).getByLabelText("Notes"), "Half a no");
      await userEvent.click(
        (await more("Backup current code")).getByRole("button", { name: "Skip" }),
      );
      const reason = within(rowOf("Backup current code")).getByLabelText("Reason");
      await userEvent.type(reason, "Half a reas");
      expect(reason).toHaveFocus();

      state.rel = release({ status: "planning", row_version: 4 });
      await refresh(view);

      expect(await screen.findByText(CAPTION)).toBeInTheDocument();
      expect(
        within(rowOf("Backup current code")).queryByLabelText("Reason"),
      ).not.toBeInTheDocument();
      expect(within(notes).getByLabelText("Notes")).toHaveValue("Half a no");
      const moreButton = rowButton(
        "Backup current code",
        "More actions for Backup current code",
      );
      await waitFor(() => expect(moreButton).toHaveFocus());
      expect(moreButton).toHaveAttribute("aria-disabled", "false");

      // Ready again: the form that went doesn't come back by itself.
      state.rel = release({ status: "ready", row_version: 5 });
      await refresh(view);
      await waitFor(() => expect(doneOn("Backup current code")).toBeVisible());
      expect(
        within(rowOf("Backup current code")).queryByLabelText("Reason"),
      ).not.toBeInTheDocument();
    });

    it("keeps a refused tick's message in the row until the release is ready", async () => {
      const state = serveReady(opsContributor);
      server.use(
        http.post(`${BASE}/runbook/steps/:id/status`, () => {
          // Someone moved the release back while this page still showed it as ready.
          state.rel = release({ status: "planning", row_version: 4 });
          return HttpResponse.json(
            { error: { code: "release_in_planning", message: CAPTION } },
            { status: 409 },
          );
        }),
      );
      const view = renderPage();
      await ready();
      await userEvent.click(doneOn("Backup current code")!);

      await waitFor(() => expect(doneOn("Backup current code")).toBeNull());
      expect(within(rowOf("Backup current code")).getByRole("alert")).toHaveTextContent(
        CAPTION,
      );
      expect(
        rowButton("Backup current code", "More actions for Backup current code"),
      ).toHaveFocus();

      state.rel = release({ status: "ready", row_version: 5 });
      await refresh(view);
      await waitFor(() => expect(doneOn("Backup current code")).toBeVisible());
      expect(within(rowOf("Backup current code")).queryByRole("alert")).toBeNull();
    });
  });

  it("Remove hidden for started steps in edit mode", async () => {
    const au = runbookFor(AU);
    // Failed then undone: back at the start, but it has still started.
    Object.assign(au.phases.pre_deployment[0], {
      last_failed: at(EARLIER),
      last_failure_reason: "Share offline",
      has_started: true,
    });
    serveReady(ops, {
      rel: release(),
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    renderPage();
    await ready();
    await editRunbook();

    const started = rowOf("Backup current code");
    expect(within(started).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(
      within(started).queryByRole("button", { name: "Remove Backup current code" }),
    ).toBeNull();
    expect(
      within(rowOf("Tag release 2524")).getByRole("button", {
        name: "Remove Tag release 2524",
      }),
    ).toBeInTheDocument();
  });

  it("destination tabs show progress, ⚠ and ✓ with text equivalents", async () => {
    const au = runbookFor(AU);
    const eu = runbookFor(EU);
    const us = runbookFor(US);
    Object.assign(au, { status: "completed", done_count: 6, total_count: 6 });
    Object.assign(eu, { status: "failed_attention", done_count: 2, total_count: 6 });
    Object.assign(us, { status: "in_progress", done_count: 3, total_count: 6 });
    serveReady(ops, { runbook: { destinations: [au, eu, us] } });
    renderPage();
    await ready();

    const switcher = within(screen.getByRole("tablist", { name: "Destinations" }));
    const auTab = switcher.getByRole("tab", {
      name: "Australia (AU), 6 of 6 done, all done",
    });
    const euTab = switcher.getByRole("tab", {
      name: "Europe (EU), 2 of 6 done, a step failed",
    });
    const usTab = switcher.getByRole("tab", { name: "United States (US), 3 of 6 done" });
    expect(auTab).toHaveTextContent("AU6/6");
    expect(auTab.querySelector('[data-mark="completed"]')).not.toBeNull();
    expect(euTab).toHaveTextContent("EU2/6");
    expect(euTab.querySelector('[data-mark="failed_attention"]')).not.toBeNull();
    expect(usTab).toHaveTextContent("US3/6");
    expect(usTab.querySelector("[data-mark]")).toBeNull();
  });

  it("not-started destinations read as a dash", async () => {
    serveReady(ops);
    renderPage();
    await ready();
    const tab = screen.getByRole("tab", { name: "Australia (AU), not started" });
    expect(tab).toHaveTextContent("AU—");
  });

  it("read-only release shows statuses without actions", async () => {
    const au = runbookFor(AU);
    Object.assign(au.phases.pre_deployment[0], {
      status: "done",
      started: at(EARLIER),
      completed: at(NOW),
      has_started: true,
    });
    serveReady(ops, {
      rel: release({ status: "completed" }),
      runbook: { destinations: [au, runbookFor(EU), runbookFor(US)] },
    });
    renderPage();
    await ready();

    expect(rowOf("Backup current code")).toHaveTextContent(
      `Done ${clock(NOW)} · Sam Ops`,
    );
    expect(rowOf("Tag release 2524")).toHaveTextContent("Not started");
    for (const row of within(destinationPanel()).getAllByRole("listitem")) {
      // Showing a finished step's instructions only reveals text, so readers get it too.
      const acts = within(row)
        .queryAllByRole("button")
        .filter((b) => !/^(Show|Hide) instructions$/.test(b.textContent ?? ""));
      expect(acts).toEqual([]);
    }
  });

  /** A poll five seconds on, after `change` alters what the server holds. */
  async function pollAfter(state: { gets: number }, change: () => void) {
    change();
    const before = state.gets;
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(state.gets).toBeGreaterThan(before));
  }

  const STALE_STEP = {
    error: {
      code: "stale_row_version",
      message: "This step was changed by someone else. Reload and try again.",
    },
  };

  it("keeps an edit form's draft across a poll that changes its step", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const state = serveReady(ops, { rel: release() });
      let body: unknown;
      server.use(
        http.patch(`${BASE}/runbook/steps/AU-tag`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(STALE_STEP, { status: 409 });
        }),
      );
      renderPage();
      await ready();
      await user.click(
        within(destinationPanel()).getByRole("button", { name: "Edit runbook" }),
      );
      await user.click(
        within(rowOf("Tag release 2524")).getByRole("button", { name: "Edit" }),
      );
      await user.type(
        within(
          screen.getByRole("form", { name: "Edit Tag release 2524" }),
        ).getByLabelText("Title"),
        " and push",
      );

      // Someone saves notes on the same step: its row version moves on.
      await pollAfter(state, () =>
        Object.assign(state.runbook.destinations[0].phases.pre_deployment[1], {
          notes_md: "Pushed by CI",
          row_version: 2,
        }),
      );
      await waitFor(() =>
        expect(
          within(rowOf("Tag release 2524")).getByRole("button", {
            name: "Notes for Tag release 2524",
          }),
        ).toBeInTheDocument(),
      );

      const form = screen.getByRole("form", { name: "Edit Tag release 2524" });
      expect(within(form).getByLabelText("Title")).toHaveValue(
        "Tag release 2524 and push",
      );
      // Saving is based on what the form opened with, so the server can refuse it.
      await user.click(within(form).getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(body).toEqual({ row_version: 1, title: "Tag release 2524 and push" }),
      );
      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "This step was changed by someone else.",
      );
      expect(within(form).getByRole("button", { name: "Reload" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a notes draft across a poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const state = serveReady(opsContributor);
      let body: unknown;
      server.use(
        http.patch(`${BASE}/runbook/steps/AU-backup/notes`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(STALE_STEP, { status: 409 });
        }),
      );
      renderPage();
      await ready();
      await user.click(
        within(rowOf("Backup current code")).getByRole("button", {
          name: "More actions for Backup current code",
        }),
      );
      await user.click(
        within(rowOf("Backup current code")).getByRole("button", { name: "Add notes" }),
      );
      await user.type(screen.getByRole("textbox", { name: "Notes" }), "Share was sl");

      await pollAfter(state, () =>
        Object.assign(state.runbook.destinations[0].phases.pre_deployment[0], {
          notes_md: "Someone else's note",
          row_version: 2,
        }),
      );
      await waitFor(() =>
        expect(
          within(rowOf("Backup current code")).getByRole("button", {
            name: "Notes for Backup current code",
          }),
        ).toBeInTheDocument(),
      );

      const notes = screen.getByRole("textbox", { name: "Notes" });
      expect(notes).toHaveValue("Share was sl");
      expect(notes).toHaveFocus();
      const form = screen.getByRole("form", { name: "Notes for Backup current code" });
      await user.click(within(form).getByRole("button", { name: "Save notes" }));
      await waitFor(() =>
        expect(body).toEqual({ notes_md: "Share was sl", row_version: 1 }),
      );
      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "This step was changed by someone else.",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Azure DevOps pipeline link", () => {
  const reader = { ...meFixture, role: "reader", permissions: ["view"] };
  const RUN = "https://dev.azure.com/example/project/_build/results?buildId=42";
  const LINK_NAME =
    "Open pipeline for Deploy API, Australia (AU), in Azure DevOps (opens in a new tab)";

  /** AU's runbook with an Azure DevOps Deploy step ahead of the Bamboo one. */
  function azureRunbook(pipeline_url: string): Runbook {
    const au = runbookFor(AU);
    au.phases.deployment.unshift(
      step("deployment", "Deploy API", {
        id: "AU-api",
        source: "component",
        component: {
          id: "e-api",
          name: "API",
          deployment_method: "azure_devops_pipeline",
        },
        added_by: lee,
        pipeline_url,
      }),
    );
    return { destinations: [au, runbookFor(EU), runbookFor(US)] };
  }

  async function ready() {
    await openRunbook();
    await within(destinationPanel()).findByRole("heading", { name: "Deploy API" });
  }

  it("an Azure DevOps Deploy step links to its pipeline in a new tab", async () => {
    serve(admin, { runbook: azureRunbook(RUN) });
    renderPage();
    await ready();

    const link = within(rowOf("Deploy API")).getByRole("link", { name: LINK_NAME });
    expect(link).toHaveAttribute("href", RUN);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent(/^Open pipeline$/);
  });

  it("says when an Azure DevOps Deploy step has no pipeline link yet", async () => {
    serve(admin, { runbook: azureRunbook("") });
    renderPage();
    await ready();

    expect(rowOf("Deploy API")).toHaveTextContent("No pipeline link");
    expect(within(rowOf("Deploy API")).queryByRole("link")).toBeNull();
  });

  it("shows nothing for Bamboo, ad hoc and template steps", async () => {
    const runbook = azureRunbook("");
    // A URL left behind on a Bamboo step (say, after a method change) is not offered.
    runbook.destinations[0].phases.deployment[1].pipeline_url = RUN;
    serve(admin, { runbook });
    renderPage();
    await ready();

    for (const title of [
      "Deploy Email Service",
      "Update IIS config",
      "Backup current code",
    ]) {
      expect(within(rowOf(title)).queryByRole("link")).toBeNull();
      expect(rowOf(title)).not.toHaveTextContent("No pipeline link");
    }
  });

  it("a reader can open the pipeline link but gets no edit field", async () => {
    serve(reader, { runbook: azureRunbook(RUN) });
    renderPage();
    await ready();

    expect(
      within(rowOf("Deploy API")).getByRole("link", { name: LINK_NAME }),
    ).toBeVisible();
    expect(
      within(destinationPanel()).queryByRole("button", { name: "Edit runbook" }),
    ).toBeNull();
    expect(
      within(rowOf("Deploy API")).queryByRole("button", { name: "Edit" }),
    ).toBeNull();
  });

  it("edits an Azure DevOps Deploy step's pipeline URL", async () => {
    const state = serve(admin, { runbook: azureRunbook("") });
    const bodies: unknown[] = [];
    server.use(
      http.patch(`${BASE}/runbook/steps/AU-api`, async ({ request }) => {
        const body = (await request.json()) as { pipeline_url: string };
        bodies.push(body);
        if (!body.pipeline_url.startsWith("https://")) {
          return HttpResponse.json(
            {
              error: {
                code: "validation_error",
                message: "Check the highlighted fields.",
                fields: [
                  {
                    field: "pipeline_url",
                    message: "Enter a link starting with http:// or https://.",
                  },
                ],
              },
            },
            { status: 422 },
          );
        }
        const s = state.runbook.destinations[0].phases.deployment[0];
        Object.assign(s, { pipeline_url: body.pipeline_url, row_version: 2 });
        return HttpResponse.json(s);
      }),
    );
    renderPage();
    await ready();
    await editRunbook();

    await userEvent.click(
      within(rowOf("Deploy API")).getByRole("button", { name: "Edit" }),
    );
    const form = screen.getByRole("form", { name: "Edit Deploy API" });
    const field = within(form).getByLabelText("Azure DevOps Pipeline URL");
    expect(field).toHaveAttribute("type", "url");
    expect(field).toHaveAccessibleDescription(
      "Link to this destination's run for this release.",
    );

    await userEvent.type(field, "dev.azure.com/run");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText("Enter a link starting with http:// or https://."),
    ).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");

    await userEvent.clear(field);
    await userEvent.type(field, RUN);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText('"Deploy API" was saved.')).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ row_version: 1, pipeline_url: RUN });
    await waitFor(() =>
      expect(
        within(rowOf("Deploy API")).getByRole("link", { name: LINK_NAME }),
      ).toHaveAttribute("href", RUN),
    );
  });

  it("offers no pipeline field when editing other steps", async () => {
    serve(admin, { runbook: azureRunbook("") });
    renderPage();
    await ready();
    await editRunbook();

    for (const title of ["Deploy Email Service", "Update IIS config"]) {
      await userEvent.click(within(rowOf(title)).getByRole("button", { name: "Edit" }));
      const form = screen.getByRole("form", { name: `Edit ${title}` });
      expect(within(form).queryByLabelText("Azure DevOps Pipeline URL")).toBeNull();
      await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    }
  });
});

describe("Runbook once the release is ready", () => {
  const RUN = "https://dev.azure.com/example/shop/_build/results?buildId=42";
  const operator = { ...admin, permissions: [...admin.permissions, "update_steps"] };
  const helper = {
    ...contributor,
    permissions: [...contributor.permissions, "update_steps"],
  };

  /** Australia's Email Service deploys through Azure DevOps. */
  function azure(): Runbook {
    const runbook = { destinations: [runbookFor(AU), runbookFor(EU)] };
    const [email] = runbook.destinations[0].phases.deployment;
    email.component = {
      ...email.component!,
      deployment_method: "azure_devops_pipeline",
    };
    return runbook;
  }
  const names = (pattern: RegExp) =>
    within(destinationPanel())
      .queryAllByRole("button", { name: pattern })
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);

  it.each([
    ["Release Admin", operator],
    ["Contributor", helper],
  ])("has no Edit runbook for a %s when ready, but still records", async (_name, me) => {
    serve(me, { rel: release({ status: "ready" }), runbook: azure() });
    renderPage();
    await openRunbook();
    await waitFor(() => expect(names(/Done/).length).toBeGreaterThan(0));
    expect(
      within(destinationPanel()).queryByRole("button", { name: "Edit runbook" }),
    ).toBeNull();
  });

  it("in progress, a Release Admin can add a step and change a pipeline link only", async () => {
    const state = serve(operator, {
      rel: release({ status: "in_progress" }),
      runbook: azure(),
    });
    const bodies: unknown[] = [];
    server.use(
      http.patch(`${BASE}/runbook/steps/AU-email`, async ({ request }) => {
        bodies.push(await request.json());
        const [email] = state.runbook.destinations[0].phases.deployment;
        Object.assign(email, { pipeline_url: RUN, row_version: 2 });
        return HttpResponse.json(email);
      }),
    );
    renderPage();
    await openRunbook();
    await editRunbook();

    expect(
      within(destinationPanel()).getByRole("button", { name: "Add step" }),
    ).toBeInTheDocument();
    expect(names(/^Edit$/)).toHaveLength(1);
    expect(names(/^Remove /)).toEqual([]);
    expect(names(/^Reorder /)).toEqual([]);

    await userEvent.click(
      within(rowOf("Deploy Email Service")).getByRole("button", { name: /^Edit/ }),
    );
    const form = screen.getByRole("form", { name: "Edit Deploy Email Service" });
    const field = within(form).getByLabelText("Azure DevOps Pipeline URL");
    expect(within(form).getAllByRole("textbox")).toEqual([field]);
    expect(field).toHaveFocus();
    await userEvent.type(field, RUN);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toEqual([{ row_version: 1, pipeline_url: RUN }]));
  });

  it("shows why a pipeline link was refused, in the form", async () => {
    const message = "This release is ready. Move it back to planning to change it.";
    serve(operator, { rel: release({ status: "in_progress" }), runbook: azure() });
    server.use(
      http.patch(`${BASE}/runbook/steps/AU-email`, () =>
        HttpResponse.json(
          { error: { code: "release_locked", message } },
          { status: 409 },
        ),
      ),
    );
    renderPage();
    await openRunbook();
    await editRunbook();
    await userEvent.click(
      within(rowOf("Deploy Email Service")).getByRole("button", { name: /^Edit/ }),
    );
    const form = screen.getByRole("form", { name: "Edit Deploy Email Service" });
    await userEvent.type(within(form).getByLabelText("Azure DevOps Pipeline URL"), RUN);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(message)).toHaveFocus();
  });

  it("in progress, a contributor can only add steps", async () => {
    serve(helper, { rel: release({ status: "in_progress" }), runbook: azure() });
    renderPage();
    await openRunbook();
    await editRunbook();
    expect(
      within(destinationPanel()).getByRole("button", { name: "Add step" }),
    ).toBeInTheDocument();
    // "Update IIS config" is their own, but it is part of the settled plan now.
    expect(names(/^Edit$|^Remove /)).toEqual([]);
  });

  it("closes an open step form when a paused release is resumed", async () => {
    const state = serve(operator, { runbook: azure() });
    const view = renderPage();
    await openRunbook();
    await editRunbook();
    await userEvent.click(
      within(rowOf("Restart workers")).getByRole("button", { name: /^Edit/ }),
    );
    expect(
      screen.getByRole("form", { name: "Edit Restart workers" }),
    ).toBeInTheDocument();

    state.rel = release({ status: "in_progress", row_version: 4 });
    await act(() => view.client.invalidateQueries());

    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Edit Restart workers" })).toBeNull(),
    );
    expect(
      within(destinationPanel()).getByRole("button", { name: "Edit runbook" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Release 2524" }),
      ).toHaveFocus(),
    );
  });

  const HELD = "Save or cancel your changes first.";
  const head = (name: string) => screen.getAllByRole("button", { name })[0];

  /** Starts a step in Australia's Deployment phase and leaves it unsaved. */
  async function draftStep() {
    await editRunbook();
    await userEvent.click(
      within(section("Deployment")).getByRole("button", { name: "Add step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    await userEvent.type(within(form).getByLabelText("Title"), "Drain queues");
    return form;
  }

  it("holds Mark ready while a step is unsaved, even from another tab", async () => {
    let posts = 0;
    serve(operator, { runbook: azure() });
    server.use(
      http.post(`${BASE}/ready`, () => {
        posts += 1;
        return HttpResponse.json(release({ status: "ready" }));
      }),
    );
    renderPage();
    await openRunbook();
    const form = await draftStep();
    await userEvent.click(screen.getByRole("tab", { name: "Overview" }));

    expect(head("Mark ready")).toHaveAttribute("aria-disabled", "true");
    expect(head("Mark ready")).toHaveAccessibleDescription(HELD);
    await userEvent.click(head("Mark ready"));
    expect(posts).toBe(0);

    await userEvent.click(screen.getByRole("tab", { name: "Runbook" }));
    expect(within(form).getByLabelText("Title")).toHaveValue("Drain queues");
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(head("Mark ready")).toHaveAttribute("aria-disabled", "false");
  });

  it("holds an open pause question once a step is being written", async () => {
    let posts = 0;
    serve(operator, { rel: release({ status: "in_progress" }), runbook: azure() });
    server.use(
      http.post(`${BASE}/planning`, () => {
        posts += 1;
        return HttpResponse.json(release());
      }),
    );
    renderPage();
    await openRunbook();
    await userEvent.click(head("Back to planning"));
    await draftStep();
    const confirm = within(
      screen.getByRole("region", { name: "Back to planning" }),
    ).getByRole("button", { name: "Back to planning" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveAccessibleDescription(expect.stringContaining(HELD));
    await userEvent.click(confirm);
    expect(posts).toBe(0);
  });

  it("holds Back to planning while a skip reason is unsaved", async () => {
    serve(operator, { rel: release({ status: "in_progress" }), runbook: azure() });
    renderPage();
    await openRunbook();
    await userEvent.click(
      await within(destinationPanel()).findByRole("button", {
        name: "More actions for Restart workers",
      }),
    );
    await userEvent.click(
      within(rowOf("Restart workers")).getByRole("button", { name: "Skip" }),
    );
    const form = screen.getByRole("form", { name: "Skip Restart workers" });
    expect(head("Back to planning")).toHaveAttribute("aria-disabled", "false");
    await userEvent.type(within(form).getByLabelText("Reason"), "Not needed");

    expect(head("Back to planning")).toHaveAttribute("aria-disabled", "true");
    expect(head("Back to planning")).toHaveAccessibleDescription(HELD);

    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(head("Back to planning")).toHaveAttribute("aria-disabled", "false");
  });

  it.each(["planning", "completed"] as const)(
    "keeps focus on the page when someone else moves the release to %s",
    async (status) => {
      const state = serve(operator, {
        rel: release({ status: "in_progress" }),
        runbook: azure(),
      });
      const view = renderPage();
      await openRunbook();
      const done = await within(destinationPanel()).findByRole("button", {
        name: "Done: Restart workers",
      });
      done.focus();
      state.rel = release({ status, row_version: 4 });
      await act(() => view.client.invalidateQueries());
      await waitFor(() => expect(done).not.toBeInTheDocument());
      await waitFor(() =>
        expect(
          screen.getByRole("heading", { level: 1, name: "Release 2524" }),
        ).toHaveFocus(),
      );
    },
  );
});
