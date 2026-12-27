import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { App } from "../app/App";
import { formatPlannedDate } from "../app/format";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { CREATE_STATE } from "./filter";
import { ReleasesPage } from "./ReleasesPage";

type Summary = components["schemas"]["ReleaseSummaryOut"];
type Release = components["schemas"]["ReleaseOut"];

const releaseAdmin = {
  ...meFixture,
  role: "release_admin",
  permissions: ["manage_releases", "add_release_components", "view"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };

const summary = (overrides: Partial<Summary>): Summary => ({
  version: "2521",
  branch: "2521",
  status: "planning",
  owner: { id: meFixture.id, display_name: "Dev Admin" },
  component_count: 0,
  unmerged_pr_count: 0,
  created_at: "2026-11-03T09:00:00Z",
  updated_at: "2026-11-03T09:00:00Z",
  completed_at: null,
  destinations: [],
  ...overrides,
});

// Newest first, as the server returns them.
const releases: Summary[] = [
  summary({
    version: "2523",
    status: "planning",
    component_count: 3,
    created_at: "2026-12-01T09:00:00Z",
  }),
  summary({
    version: "2522",
    status: "cancelled",
    component_count: 1,
    created_at: "2026-11-17T09:00:00Z",
  }),
  summary({ version: "2521", status: "in_progress", component_count: 0 }),
];

type CatalogueDestination = components["schemas"]["DestinationOut"];
type CatalogueComponent = components["schemas"]["ComponentOut"];

const destination = (
  name: string,
  code: string,
  is_active = true,
): CatalogueDestination => ({
  id: `d-${code.toLowerCase()}`,
  name,
  code,
  is_active,
  row_version: 1,
  created_at: "2026-10-01T09:00:00Z",
});

const component = (id: string, name: string, is_active = true): CatalogueComponent => ({
  id,
  name,
  description: "",
  deployment_method: "bamboo",
  team: "",
  github_repo: "",
  deployment_order: null,
  is_active,
  row_version: 1,
  created_at: "2026-10-01T09:00:00Z",
});

// The server returns catalogues in name order, archived ones included.
const destinationCatalogue = [
  destination("Australia", "AU"),
  destination("Europe", "EU"),
  destination("Old Region", "OLD", false),
  destination("United States", "US"),
];
const componentCatalogue = [
  component("c-billing", "Billing API"),
  component("c-legacy", "Legacy Portal", false),
  component("c-search", "Search"),
  component("c-web", "Web App"),
];

// Active Admins and Release Admins, in name order, as the server returns them.
const ownerCandidates = [
  { id: meFixture.id, display_name: "Dev Admin" },
  { id: "u-priya", display_name: "Priya Shah" },
];
const OWNER_MESSAGE = "Choose an active Admin or Release Admin.";

function signedIn(
  me: object,
  list: Summary[] = releases,
  catalogues: {
    destinations?: CatalogueDestination[];
    components?: CatalogueComponent[];
  } = {},
) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get("/api/v1/releases/owner-candidates", () =>
      HttpResponse.json(ownerCandidates),
    ),
    http.get("/api/v1/releases", () => HttpResponse.json(list)),
    http.get("/api/v1/destinations", () =>
      HttpResponse.json(catalogues.destinations ?? []),
    ),
    http.get("/api/v1/components", () => HttpResponse.json(catalogues.components ?? [])),
  );
}

const withCatalogues = {
  destinations: destinationCatalogue,
  components: componentCatalogue,
};

/** Serves a successful create and records what was sent. */
function acceptCreate() {
  const sent: { body: Record<string, unknown> | null } = { body: null };
  server.use(
    http.post("/api/v1/releases", async ({ request }) => {
      sent.body = (await request.json()) as Record<string, unknown>;
      const created: Release = {
        version: String(sent.body.version),
        branch: String(sent.body.version),
        status: "planning",
        summary_md: "",
        pull_requests: [],
        components: [],
        destinations: [],
        status_reason: null,
        created_at: "2026-12-02T09:00:00Z",
        created_by: { id: meFixture.id, display_name: "Dev Admin" },
        owner: { id: meFixture.id, display_name: "Dev Admin" },
        updated_at: "2026-12-02T09:00:00Z",
        row_version: 1,
        completed_at: null,
        completed_by: null,
        can_complete: false,
        merge_check: "off",
        pr_detection: { enabled: false, repos: [], limit_reached: false },
      };
      return HttpResponse.json(created, { status: 201 });
    }),
  );
  return sent;
}

const createForm = () => screen.getByRole("form", { name: "Create release" });
const releaseDestinations = () =>
  within(createForm()).getByRole("group", { name: "Destinations" });
const panel = (name: string) => within(createForm()).getByRole("group", { name });
/** A release destination's row in the create form: its tick, and its date while ticked. */
const destinationRow = (label: string) =>
  within(releaseDestinations()).getByRole("checkbox", { name: label }).closest("li")!;
const ownerSelect = () =>
  within(createForm()).getByRole("combobox", { name: "Release owner" });
const tick = (label: string) =>
  userEvent.click(within(releaseDestinations()).getByRole("checkbox", { name: label }));
const validationFailed = (fields: { field: string; message: string }[]) =>
  HttpResponse.json(
    { error: { code: "validation_failed", message: fields[0].message, fields } },
    { status: 422 },
  );
/** A pending component's row in the create form, found by its name. */
const pendingRow = (name: string) =>
  within(within(createForm()).getByRole("list", { name: "Components to add" }))
    .getAllByRole("listitem")
    .find((li) => li.querySelector(".entry-name")?.textContent === name)!;
const scopeOf = (name: string) =>
  pendingRow(name).querySelector(".entry-meta")?.textContent;

async function openCreate() {
  await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
  // The catalogues load with the form.
  await within(createForm()).findByRole("checkbox", { name: "Europe (EU)" });
}

async function addPending(name: string) {
  await userEvent.selectOptions(
    within(createForm()).getByRole("combobox", { name: "Component" }),
    name,
  );
  await userEvent.click(within(createForm()).getByRole("button", { name: "Add" }));
}

async function openScope(name: string) {
  await userEvent.click(
    within(pendingRow(name)).getByRole("button", { name: `Destinations for ${name}` }),
  );
  return within(pendingRow(name)).getByRole("group", { name: "Destinations" });
}

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

// "Create release" names both the opener and the submit button; the submit sits in the form.
const submitCreate = () =>
  userEvent.click(
    within(screen.getByRole("form", { name: "Create release" })).getByRole("button", {
      name: "Create release",
    }),
  );

const rowOf = (version: string) =>
  screen.getByRole("rowheader", { name: version }).closest("tr") as HTMLElement;

describe("ReleasesPage", () => {
  it("releases list shows an Owner column", async () => {
    signedIn(reader, [
      summary({ version: "2524", owner: { id: "u-ana", display_name: "Ana Ruiz" } }),
      summary({ version: "2523" }),
    ]);
    renderWithProviders(<ReleasesPage />, "/releases");
    await screen.findByRole("rowheader", { name: "2524" });

    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.indexOf("Owner")).toBe(headers.indexOf("Status") + 1);
    expect(
      within(rowOf("2524")).getByRole("cell", { name: "Ana Ruiz" }),
    ).toBeInTheDocument();
    expect(
      within(rowOf("2523")).getByRole("cell", { name: "Dev Admin" }),
    ).toBeInTheDocument();
  });

  it("shows a ready release in its own pill, not the yellow of one running now", async () => {
    signedIn(releaseAdmin);
    server.use(
      http.get("/api/v1/releases", () =>
        HttpResponse.json([summary({ version: "2524", status: "ready" })]),
      ),
    );
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2524" });

    const pill = within(rowOf("2524")).getByText("Ready");
    expect(pill).toHaveClass("status-pill");
    expect(pill).toHaveAttribute("data-tone", "ready");
  });

  it("lists releases newest first with status as words", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });

    const versions = screen.getAllByRole("rowheader").map((th) => th.textContent);
    expect(versions).toEqual(["2523", "2522", "2521"]);
    expect(screen.getByRole("link", { name: "2523" })).toHaveAttribute(
      "href",
      "/releases/2523",
    );
    expect(rowOf("2523")).toHaveTextContent("Planning");
    expect(rowOf("2522")).toHaveTextContent("Cancelled");
    expect(rowOf("2521")).toHaveTextContent("In progress");
    for (const [version, word, tone] of [
      ["2523", "Planning", "neutral"],
      ["2522", "Cancelled", "quiet"],
      ["2521", "In progress", "current"],
    ]) {
      const pill = within(rowOf(version)).getByText(word);
      expect(pill).toHaveClass("status-pill");
      expect(pill).toHaveAttribute("data-tone", tone);
    }
    // Cancelled releases stay in place, desaturated.
    expect(rowOf("2522")).toHaveClass("row-inactive");
    expect(rowOf("2523")).not.toHaveClass("row-inactive");
  });

  it("releases list shows each destination's code and nothing else", async () => {
    signedIn(releaseAdmin, [
      summary({
        version: "2524",
        status: "in_progress",
        destinations: [
          {
            code: "AU",
            status: "completed",
            done_count: 18,
            total_count: 18,
            planned_on: "2026-12-04",
          },
          {
            code: "EU",
            status: "failed_attention",
            done_count: 9,
            total_count: 20,
            planned_on: null,
          },
          {
            code: "US",
            status: "not_started",
            done_count: 0,
            total_count: 20,
            planned_on: "2026-12-05",
          },
        ],
      }),
      summary({ version: "2525", destinations: [] }),
    ]);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2524" });

    expect(
      screen.getByRole("columnheader", { name: "Destinations" }),
    ).toBeInTheDocument();
    const cell = within(rowOf("2524")).getByRole("list", { name: "Destinations" });
    expect(
      within(cell)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["AU", "EU", "US"]);
    const row = rowOf("2524");
    for (const gone of [
      "18/18",
      "9/20",
      "—",
      "done",
      formatPlannedDate("2026-12-04"),
      formatPlannedDate("2026-12-05"),
    ]) {
      expect(row).not.toHaveTextContent(gone);
    }
    expect(row.querySelector("[data-mark]")).toBeNull();
    expect(rowOf("2525")).toHaveTextContent("No destinations");
  });

  it("the list leaves branch and component count to the release page", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Version",
      "Status",
      "Owner",
      "Destinations",
      "Created",
    ]);
    expect(rowOf("2523")).not.toHaveTextContent("release/2523");
    expect(rowOf("2523")).not.toHaveTextContent("3 components");
    expect(rowOf("2521")).not.toHaveTextContent("No branch");
    expect(rowOf("2521")).not.toHaveTextContent("No components");
  });

  it("the search count agrees with a single release", async () => {
    signedIn(releaseAdmin, [releases[0]]);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: releases[0].version });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search releases" }), "2");
    expect(screen.getByText("Showing 1 of 1 release")).toBeInTheDocument();
  });

  it("searches by version", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });

    const search = screen.getByRole("searchbox", { name: "Search releases" });
    await userEvent.type(search, "2522");
    expect(screen.getAllByRole("rowheader").map((th) => th.textContent)).toEqual([
      "2522",
    ]);
    expect(screen.getByText("Showing 1 of 3 releases")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);

    await userEvent.type(search, "9999");
    expect(screen.getByText("No releases match “9999”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);
  });

  const statusFilter = () => screen.getByRole("combobox", { name: "Status" });
  const versions = () => screen.getAllByRole("rowheader").map((th) => th.textContent);

  it("filters by status, in the list and the address", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />, "/releases");
    await screen.findByRole("rowheader", { name: "2523" });
    expect(
      within(statusFilter())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "All",
      "Open",
      "Planning",
      "Ready",
      "In progress",
      "Completed",
      "Cancelled",
    ]);
    expect(statusFilter()).toHaveDisplayValue("All");

    await userEvent.selectOptions(statusFilter(), "Open");
    expect(versions()).toEqual(["2523", "2521"]);
    expect(screen.getByTestId("location-search")).toHaveTextContent("?status=open");
    expect(screen.getByText("Showing 2 of 3 releases")).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search releases" }),
      "2521",
    );
    expect(versions()).toEqual(["2521"]);
    expect(screen.getByText("Showing 1 of 3 releases")).toBeInTheDocument();

    await userEvent.selectOptions(statusFilter(), "All");
    expect(screen.getByTestId("location-search")).toBeEmptyDOMElement();
  });

  it("opens filtered from an address, including completed in the last 90 days", async () => {
    const recently = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    signedIn(reader, [
      summary({ version: "2524", status: "completed", completed_at: recently }),
      summary({
        version: "2523",
        status: "completed",
        completed_at: "2020-01-01T09:00:00Z",
      }),
    ]);
    renderWithProviders(<ReleasesPage />, "/releases?status=completed&since=90d");
    await screen.findByRole("rowheader", { name: "2524" });
    expect(versions()).toEqual(["2524"]);
    expect(statusFilter()).toHaveDisplayValue("Completed in the last 90 days");

    await userEvent.selectOptions(statusFilter(), "Completed");
    expect(versions()).toEqual(["2524", "2523"]);
    expect(
      within(statusFilter()).queryByRole("option", {
        name: "Completed in the last 90 days",
      }),
    ).toBeNull();
  });

  it("shows every release for a status it doesn't know", async () => {
    signedIn(reader);
    renderWithProviders(<ReleasesPage />, "/releases?status=nonsense");
    await screen.findByRole("rowheader", { name: "2523" });
    expect(versions()).toHaveLength(3);
    expect(statusFilter()).toHaveDisplayValue("All");
  });

  it("says when nothing matches the filters, and clears them", async () => {
    signedIn(reader);
    renderWithProviders(<ReleasesPage />, "/releases?status=ready");
    expect(
      await screen.findByText("No releases match these filters"),
    ).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Search releases" });
    await userEvent.type(search, "25");
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(versions()).toHaveLength(3);
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByTestId("location-search")).toBeEmptyDOMElement();
  });

  it("opens the form for someone sent here to create a release", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />, { pathname: "/releases", state: CREATE_STATE });
    const form = await screen.findByRole("form", { name: "Create release" });
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create release" })).toHaveFocus(),
    );
  });

  it("shows the list to someone sent to create a release who can't", async () => {
    signedIn(reader);
    renderWithProviders(<ReleasesPage />, { pathname: "/releases", state: CREATE_STATE });
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("creates a release and opens it", async () => {
    signedIn(releaseAdmin);
    let sent: Record<string, string> | null = null;
    server.use(
      http.post("/api/v1/releases", async ({ request }) => {
        sent = (await request.json()) as Record<string, string>;
        const created: Release = {
          version: "2524",
          branch: "2524",
          status: "planning",
          summary_md: sent.summary_md,
          pull_requests: [],
          components: [],
          destinations: [],
          status_reason: null,
          created_at: "2026-12-02T09:00:00Z",
          created_by: { id: meFixture.id, display_name: "Dev Admin" },
          owner: { id: meFixture.id, display_name: "Dev Admin" },
          updated_at: "2026-12-02T09:00:00Z",
          row_version: 1,
          completed_at: null,
          completed_by: null,
          can_complete: false,
          merge_check: "off",
          pr_detection: { enabled: false, repos: [], limit_reached: false },
        };
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));

    const version = screen.getByLabelText("Version");
    expect(version).toHaveFocus();
    expect(
      screen.getByText(
        "Letters, numbers, dots, dashes or underscores. It can't be changed later.",
      ),
    ).toBeInTheDocument();
    await userEvent.type(version, " 2524 ");
    await userEvent.type(screen.getByLabelText("Summary"), "Ships **billing**.");
    await userEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByText("billing").tagName).toBe("STRONG");
    await submitCreate();

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent).toEqual({
      version: "2524",
      summary_md: "Ships **billing**.",
      owner_id: meFixture.id,
      destinations: [],
      components: [],
    });
  });

  it("creates a release with destinations and components in one request", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();

    // Active destinations only, by name with their codes; nothing ticked to start.
    const group = releaseDestinations();
    expect(
      within(group)
        .getAllByRole("checkbox")
        .map((c) => c.closest("label")?.textContent),
    ).toEqual(["Australia (AU)", "Europe (EU)", "United States (US)"]);
    expect(within(group).queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "United States (US)" }),
    );
    await userEvent.click(within(group).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Australia (AU)" }),
    );

    // The picker offers active components not already in the list.
    const picker = within(createForm()).getByRole("combobox", { name: "Component" });
    expect(
      within(picker)
        .getAllByRole("option")
        .filter((o) => !(o as HTMLOptionElement).disabled)
        .map((o) => o.textContent),
    ).toEqual(["Billing API", "Search", "Web App"]);
    await addPending("Billing API");
    await addPending("Search");
    expect(within(picker).queryByRole("option", { name: "Billing API" })).toBeNull();
    expect(scopeOf("Billing API")).toBe("All destinations");
    expect(scopeOf("Search")).toBe("All destinations");

    // A component's boxes are the release's ticked destinations, all ticked by default.
    const scope = await openScope("Search");
    expect(within(scope).getAllByRole("checkbox", { checked: true })).toHaveLength(3);
    expect(
      within(scope).getByText("Ticking every destination includes ones added later."),
    ).toBeInTheDocument();
    await userEvent.click(
      within(scope).getByRole("checkbox", { name: "United States (US)" }),
    );
    expect(scopeOf("Search")).toBe("AU, EU");

    await submitCreate();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent.body).toEqual({
      version: "2524",
      summary_md: "",
      owner_id: meFixture.id,
      destinations: [
        { destination_id: "d-au" },
        { destination_id: "d-eu" },
        { destination_id: "d-us" },
      ],
      components: [
        { component_id: "c-billing", all_destinations: true },
        {
          component_id: "c-search",
          all_destinations: false,
          destination_ids: ["d-au", "d-eu"],
        },
      ],
    });
  });

  it("release destination ticks flow into each pending component", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    const group = releaseDestinations();
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    await userEvent.click(within(group).getByRole("checkbox", { name: "Europe (EU)" }));
    await addPending("Billing API");
    await addPending("Search");
    await addPending("Web App");

    const search = await openScope("Search");
    await userEvent.click(
      within(search).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    expect(scopeOf("Search")).toBe("EU");
    const web = await openScope("Web App");
    await userEvent.click(within(web).getByRole("checkbox", { name: "Australia (AU)" }));
    await userEvent.click(within(web).getByRole("checkbox", { name: "Europe (EU)" }));
    expect(scopeOf("Web App")).toBe("Goes to no destinations");

    // Unticking a release destination takes it out of every component; "all" stays all.
    await userEvent.click(within(group).getByRole("checkbox", { name: "Europe (EU)" }));
    expect(scopeOf("Billing API")).toBe("All destinations");
    expect(scopeOf("Search")).toBe("Goes to no destinations");
    expect(
      within(pendingRow("Search")).queryByRole("checkbox", { name: "Europe (EU)" }),
    ).toBeNull();

    // A newly ticked one joins the "all" components only.
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "United States (US)" }),
    );
    const billing = await openScope("Billing API");
    expect(
      within(billing).getByRole("checkbox", { name: "United States (US)" }),
    ).toBeChecked();
    expect(
      within(billing).getByRole("checkbox", { name: "Australia (AU)" }),
    ).toBeChecked();
    expect(
      within(pendingRow("Search")).getByRole("checkbox", { name: "United States (US)" }),
    ).not.toBeChecked();

    // Ticking every box of a limited component makes it "all" again.
    await userEvent.click(
      within(pendingRow("Search")).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    expect(scopeOf("Search")).toBe("AU");
    await userEvent.click(
      within(pendingRow("Search")).getByRole("checkbox", { name: "United States (US)" }),
    );
    expect(scopeOf("Search")).toBe("All destinations");

    // Removing a pending component puts it back in the picker.
    await userEvent.click(
      within(pendingRow("Billing API")).getByRole("button", {
        name: "Remove Billing API",
      }),
    );
    expect(
      within(createForm()).getByRole("option", { name: "Billing API" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(createForm()).getByRole("combobox", { name: "Component" }),
      ).toHaveFocus(),
    );

    await submitCreate();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent.body?.components).toEqual([
      { component_id: "c-search", all_destinations: true },
      { component_id: "c-web", all_destinations: false, destination_ids: [] },
    ]);
  });

  it("asks for a component before adding one", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.click(within(createForm()).getByRole("button", { name: "Add" }));
    const picker = within(createForm()).getByRole("combobox", { name: "Component" });
    expect(picker).toHaveAttribute("aria-invalid", "true");
    expect(picker).toHaveAccessibleDescription(/Choose a component\./);
    expect(picker).toHaveFocus();
  });

  it("shows nested errors on their rows and focuses the first", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    server.use(
      http.post("/api/v1/releases", () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_failed",
              message: "Choose an active component.",
              fields: [
                {
                  field: "components.0.component_id",
                  message: "Choose an active component.",
                },
                {
                  field: "components.1.destination_ids",
                  message: "Choose destinations in this release.",
                },
              ],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.click(
      within(releaseDestinations()).getByRole("checkbox", { name: "Europe (EU)" }),
    );
    await addPending("Billing API");
    await addPending("Search");
    await submitCreate();

    const remove = await within(pendingRow("Billing API")).findByRole("button", {
      name: "Remove Billing API",
    });
    await waitFor(() => expect(remove).toHaveFocus());
    expect(remove).toHaveAccessibleDescription("Choose an active component.");
    // The destination error opens that row's boxes so the fix is in reach.
    const search = within(pendingRow("Search")).getByRole("group", {
      name: "Destinations",
    });
    expect(
      within(search).getByText("Choose destinations in this release."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/releases$/);
  });

  it("a limited row covering every release destination becomes all", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    const group = releaseDestinations();
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    await userEvent.click(within(group).getByRole("checkbox", { name: "Europe (EU)" }));
    await addPending("Search");
    const scope = await openScope("Search");
    await userEvent.click(
      within(scope).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    expect(scopeOf("Search")).toBe("EU");

    // Without Australia, Europe is every destination: the row is shown, and sent, as all.
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    expect(scopeOf("Search")).toBe("All destinations");
    // So ticking Australia again brings it back in, like any "all" component.
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Australia (AU)" }),
    );
    expect(scopeOf("Search")).toBe("All destinations");
    expect(
      within(pendingRow("Search")).getByRole("checkbox", { name: "Australia (AU)" }),
    ).toBeChecked();
  });

  it("a row with only a destinations error focuses its first box", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    server.use(
      http.post("/api/v1/releases", () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_failed",
              message: "Choose destinations in this release.",
              fields: [
                {
                  field: "components.0.destination_ids",
                  message: "Choose destinations in this release.",
                },
              ],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.click(
      within(releaseDestinations()).getByRole("checkbox", { name: "Europe (EU)" }),
    );
    await addPending("Search");
    await submitCreate();

    await waitFor(() =>
      expect(
        within(pendingRow("Search")).getByRole("checkbox", { name: "Europe (EU)" }),
      ).toHaveFocus(),
    );
    expect(
      within(pendingRow("Search")).getByText("Choose destinations in this release."),
    ).toBeInTheDocument();
  });

  it("a destinations error on a row without boxes shows under its name", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    server.use(
      http.post("/api/v1/releases", () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_failed",
              message: "Choose destinations in this release.",
              fields: [
                {
                  field: "components.0.destination_ids",
                  message: "Choose destinations in this release.",
                },
              ],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    // No release destinations ticked, so the row has no boxes to open.
    await addPending("Search");
    await submitCreate();

    const remove = within(pendingRow("Search")).getByRole("button", {
      name: "Remove Search",
    });
    await waitFor(() => expect(remove).toHaveFocus());
    expect(remove).toHaveAccessibleDescription("Choose destinations in this release.");
  });

  it("renders Details, Destinations and Components panels", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();

    const details = panel("Details");
    expect(within(details).getByLabelText("Version")).toBeInTheDocument();
    expect(within(details).getByLabelText("Branch")).toHaveAccessibleDescription(
      "Optional. Releases look for PRs from this branch. Leave it empty to use the version.",
    );
    expect(
      within(details).getByRole("combobox", { name: "Release owner" }),
    ).toBeInTheDocument();
    expect(within(details).getByLabelText("Summary")).toBeInTheDocument();
    expect(releaseDestinations()).toHaveAccessibleDescription(
      "Each gets its own runbook. Add a planned date if you know it.",
    );
    expect(
      within(panel("Components")).getByRole("combobox", { name: "Component" }),
    ).toBeInTheDocument();
    // The actions sit below the panels, not inside one.
    const submit = within(createForm()).getByRole("button", { name: "Create release" });
    for (const name of ["Details", "Destinations", "Components"]) {
      expect(panel(name)).not.toContainElement(submit);
    }
  });

  it("release owner defaults to the signed-in user and lists candidates", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();

    const owner = await within(createForm()).findByRole("option", {
      name: "Dev Admin (you)",
    });
    expect((owner as HTMLOptionElement).selected).toBe(true);
    expect(ownerSelect()).toHaveValue(meFixture.id);
    expect(
      within(ownerSelect())
        .getAllByRole("option")
        .filter((o) => !(o as HTMLOptionElement).disabled)
        .map((o) => o.textContent),
    ).toEqual(["Dev Admin (you)", "Priya Shah"]);
  });

  it("sends owner_id and destinations with planned dates", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await within(createForm()).findByRole("option", { name: "Priya Shah" });
    await userEvent.selectOptions(ownerSelect(), "Priya Shah");
    await tick("Australia (AU)");
    await tick("Europe (EU)");
    await userEvent.type(
      within(destinationRow("Australia (AU)")).getByLabelText(
        "Planned date for Australia",
      ),
      "2026-12-09",
    );
    await submitCreate();

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent.body).toEqual({
      version: "2524",
      summary_md: "",
      owner_id: "u-priya",
      destinations: [
        { destination_id: "d-au", planned_on: "2026-12-09" },
        { destination_id: "d-eu" },
      ],
      components: [],
    });
  });

  it("keeps a typed planned date across untick and re-tick, sends only ticked", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await tick("Australia (AU)");
    await tick("Europe (EU)");
    await userEvent.type(
      within(destinationRow("Australia (AU)")).getByLabelText(
        "Planned date for Australia",
      ),
      "2026-12-09",
    );
    await userEvent.type(
      within(destinationRow("Europe (EU)")).getByLabelText("Planned date for Europe"),
      "2026-12-10",
    );

    await tick("Australia (AU)");
    expect(
      within(destinationRow("Australia (AU)")).queryByLabelText(
        "Planned date for Australia",
      ),
    ).toBeNull();
    await tick("Australia (AU)");
    expect(
      within(destinationRow("Australia (AU)")).getByLabelText(
        "Planned date for Australia",
      ),
    ).toHaveValue("2026-12-09");

    // Europe's date stays in the form, but an unticked destination isn't sent.
    await tick("Europe (EU)");
    await submitCreate();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent.body?.destinations).toEqual([
      { destination_id: "d-au", planned_on: "2026-12-09" },
    ]);
  });

  it("date field shows only for ticked destinations", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();

    expect(
      within(releaseDestinations()).queryAllByLabelText(/^Planned date/),
    ).toHaveLength(0);
    await tick("Europe (EU)");
    const dates = within(releaseDestinations()).getAllByLabelText(/^Planned date/);
    expect(dates).toHaveLength(1);
    expect(destinationRow("Europe (EU)")).toContainElement(dates[0]);
    expect(dates[0]).toHaveAttribute("type", "date");
  });

  it("owner error shows in Details and focuses the select", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    server.use(
      http.post("/api/v1/releases", () =>
        validationFailed([{ field: "owner_id", message: OWNER_MESSAGE }]),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await within(createForm()).findByRole("option", { name: "Dev Admin (you)" });
    await submitCreate();

    expect(await within(panel("Details")).findByText(OWNER_MESSAGE)).toBeInTheDocument();
    const owner = ownerSelect();
    expect(owner).toHaveAttribute("aria-invalid", "true");
    expect(owner).toHaveAccessibleDescription(OWNER_MESSAGE);
    await waitFor(() => expect(owner).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("destination row error shows on its row", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    server.use(
      http.post("/api/v1/releases", () =>
        validationFailed([
          {
            field: "destinations.1.destination_id",
            message: "Choose an active destination.",
          },
        ]),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    // Sent in name order, so index 1 is United States, though it was ticked first.
    await tick("United States (US)");
    await tick("Australia (AU)");
    await submitCreate();

    const us = destinationRow("United States (US)");
    expect(
      await within(us).findByText("Choose an active destination."),
    ).toBeInTheDocument();
    const box = within(us).getByRole("checkbox", { name: "United States (US)" });
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveAccessibleDescription("Choose an active destination.");
    await waitFor(() => expect(box).toHaveFocus());
    const au = destinationRow("Australia (AU)");
    expect(within(au).queryByText("Choose an active destination.")).toBeNull();
    expect(within(au).getByRole("checkbox")).not.toHaveAttribute("aria-invalid");
  });

  it("candidates load failure offers Retry", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    let fail = true;
    server.use(
      http.get("/api/v1/releases/owner-candidates", () =>
        fail
          ? apiError(500, "internal_error", "Something went wrong.")
          : HttpResponse.json(ownerCandidates),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();

    const retry = await within(panel("Details")).findByRole("button", { name: "Retry" });
    expect(
      within(createForm()).queryByRole("combobox", { name: "Release owner" }),
    ).toBeNull();
    expect(
      within(panel("Details")).getByRole("group", { name: "Release owner" }),
    ).toContainElement(retry);
    // With no list there is no owner to send: the reason points at the way out.
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await submitCreate();
    await waitFor(() => expect(retry).toHaveFocus());
    expect(retry).toHaveAccessibleDescription(OWNER_MESSAGE);
    fail = false;
    await userEvent.click(retry);
    expect(
      await within(createForm()).findByRole("option", { name: "Dev Admin (you)" }),
    ).toBeInTheDocument();
    expect(ownerSelect()).toHaveValue(meFixture.id);
  });

  it("asks for an owner when the signed-in user isn't a candidate", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    let posted = false;
    server.use(
      http.get("/api/v1/releases/owner-candidates", () =>
        HttpResponse.json([{ id: "u-priya", display_name: "Priya Shah" }]),
      ),
      http.post("/api/v1/releases", () => {
        posted = true;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    const placeholder = await within(createForm()).findByRole("option", {
      name: "Choose an owner",
    });
    expect((placeholder as HTMLOptionElement).selected).toBe(true);
    expect(ownerSelect()).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await submitCreate();

    const owner = ownerSelect();
    expect(owner).toHaveAccessibleDescription(OWNER_MESSAGE);
    await waitFor(() => expect(owner).toHaveFocus());
    expect(posted).toBe(false);
  });

  it("the owner select waits for the list, and a submit meanwhile settles once it arrives", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    let release!: () => void;
    const arrived = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/v1/releases/owner-candidates", async () => {
        await arrived;
        return HttpResponse.json(ownerCandidates);
      }),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    const owner = ownerSelect();
    expect(owner).toBeDisabled();
    expect(
      within(owner).getByRole("option", { name: "Loading people" }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await submitCreate();
    expect(sent.body).toBeNull();
    expect(within(panel("Details")).getByText(OWNER_MESSAGE)).toBeInTheDocument();

    // The list confirms the signed-in user, so the owner is set and the message goes.
    release();
    await waitFor(() => expect(ownerSelect()).toHaveValue(meFixture.id));
    expect(within(panel("Details")).queryByText(OWNER_MESSAGE)).toBeNull();
    await submitCreate();
    await waitFor(() => expect(sent.body?.owner_id).toBe(meFixture.id));
  });

  it("sends a typed branch, trimmed", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.type(screen.getByLabelText("Branch"), " release/2524 ");
    await submitCreate();
    await waitFor(() => expect(sent.body?.branch).toBe("release/2524"));
  });

  it("leaves a blank branch out, so the release uses its version", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const sent = acceptCreate();
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.type(screen.getByLabelText("Branch"), "   ");
    await submitCreate();
    await waitFor(() => expect(sent.body?.version).toBe("2524"));
    expect(sent.body).not.toHaveProperty("branch");
  });

  it("shows a refused branch under the field and moves focus there", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    const message = "Enter a Git branch name, like 2701.";
    server.use(
      http.post("/api/v1/releases", () =>
        validationFailed([{ field: "branch", message }]),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await openCreate();
    await userEvent.type(screen.getByLabelText("Version"), "2524");
    await userEvent.type(screen.getByLabelText("Branch"), "bad branch");
    await submitCreate();
    expect(await screen.findByText(message)).toBeInTheDocument();
    const branch = screen.getByLabelText("Branch");
    expect(branch).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(branch).toHaveFocus());
  });

  it("shows version_taken on the Version field", async () => {
    signedIn(releaseAdmin);
    server.use(
      http.post("/api/v1/releases", () =>
        apiError(409, "version_taken", "Release 2523 already exists."),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
    await userEvent.type(screen.getByLabelText("Version"), "2523");
    await submitCreate();

    expect(await screen.findByText("Release 2523 already exists.")).toBeInTheDocument();
    const version = screen.getByLabelText("Version");
    expect(version).toHaveAttribute("aria-invalid", "true");
    expect(version).toHaveFocus();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/releases$/);
  });

  it("a repeated blank submit brings focus back to Version", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
    await submitCreate();
    const version = screen.getByLabelText("Version");
    expect(version).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Use 1–32 letters, numbers, dots, dashes or underscores."),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Summary"));
    await submitCreate();
    expect(version).toHaveFocus();
  });

  it("Create release only with manage_releases", async () => {
    signedIn(reader);
    const first = renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });
    expect(screen.queryByRole("button", { name: "Create release" })).toBeNull();
    first.unmount();

    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    expect(
      await screen.findByRole("button", { name: "Create release" }),
    ).toBeInTheDocument();
  });

  it("the page head drops its Create release while the form is open", async () => {
    signedIn(releaseAdmin, releases, withCatalogues);
    renderWithProviders(<ReleasesPage />);
    await openCreate();
    // The form's submit is then the only Create release, so a filled form can't be thrown away.
    expect(screen.getAllByRole("button", { name: "Create release" })).toEqual([
      within(createForm()).getByRole("button", { name: "Create release" }),
    ]);

    await userEvent.click(within(createForm()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Create release" })).toBeNull();
    const opener = screen.getByRole("button", { name: "Create release" });
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("shows only the form while creating, and the list as it was after Cancel", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("table");
    await userEvent.type(screen.getByLabelText("Search releases"), "2522");
    await userEvent.click(screen.getByRole("button", { name: "Create release" }));

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("New release");
    expect(screen.queryByText("Every release, newest first.")).not.toBeInTheDocument();
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Releases");
    expect(screen.getByLabelText("Search releases")).toHaveValue("2522");
    expect(screen.getByRole("link", { name: "2522" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "2523" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create release" })).toHaveFocus();
  });

  it("the first release's form replaces the empty list too", async () => {
    signedIn(releaseAdmin, []);
    renderWithProviders(<ReleasesPage />);
    await screen.findByText("No releases yet.");
    await userEvent.click(screen.getByRole("button", { name: "Create release" }));
    expect(screen.queryByText("No releases yet.")).not.toBeInTheDocument();
  });

  it("Releases in the nav brings the list back from the form", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<App />, "/releases");
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await userEvent.click(
      within(screen.getByRole("navigation")).getByRole("link", { name: "Releases" }),
    );
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Create release" }),
    ).not.toBeInTheDocument();
  });

  it("explains the empty list to whoever is looking", async () => {
    signedIn(reader, []);
    const first = renderWithProviders(<ReleasesPage />);
    expect(await screen.findByText("No releases yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Releases appear here once a Release Admin creates one."),
    ).toBeInTheDocument();
    first.unmount();

    signedIn(releaseAdmin, []);
    renderWithProviders(<ReleasesPage />);
    expect(
      await screen.findByText(
        "Create the first release to start tracking what it ships.",
      ),
    ).toBeInTheDocument();
  });

  it("Releases is the first nav item for everyone", async () => {
    signedIn(reader);
    const first = renderWithProviders(<App />, "/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const links = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent);
    // Home is the shell's own link; Releases leads the feature items.
    expect(links).toEqual(["Home", "Releases"]);
    const index = screen.getByRole("list", { name: "Where to go" });
    expect(within(index).getAllByRole("link")[0]).toHaveTextContent("Releases");
    first.unmount();

    signedIn(meFixture);
    renderWithProviders(<App />, "/");
    const adminNav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(adminNav).getAllByRole("link")[1]).toHaveTextContent("Releases");
    expect(within(adminNav).getByRole("link", { name: "Releases" })).toHaveAttribute(
      "href",
      "/releases",
    );
  });
});
