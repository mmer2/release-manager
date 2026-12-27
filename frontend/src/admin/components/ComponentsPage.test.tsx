import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { ComponentForm } from "./ComponentForm";
import { ComponentsPage } from "./ComponentsPage";
import { parseDeploymentOrder } from "./deploymentOrder";

type Component = components["schemas"]["ComponentOut"];

const api: Component = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Billing API",
  description: "Invoices and payments.",
  deployment_method: null,
  team: "",
  github_repo: "",
  deployment_order: null,
  is_active: true,
  created_at: "2026-11-01T09:00:00Z",
  row_version: 2,
};
const legacy: Component = {
  ...api,
  id: "22222222-2222-4222-8222-222222222222",
  name: "Legacy Portal",
  description: "",
  is_active: false,
  row_version: 5,
};

function listing(items: Component[]) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/components", () => HttpResponse.json(items)),
  );
}

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

const rowOf = async (name: string) =>
  (await screen.findByRole("cell", { name })).closest("tr")!;

describe("ComponentsPage", () => {
  it("adds a component and shows it", async () => {
    const items = [api];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/components", () => HttpResponse.json(items)),
      http.post("/api/v1/components", async ({ request }) => {
        const body = (await request.json()) as Record<string, string>;
        expect(body).toEqual({
          name: "Search",
          description: "Full-text search.",
          deployment_method: "bamboo",
          team: "",
          github_repo: "",
          deployment_order: null,
        });
        const created = {
          ...api,
          ...body,
          id: "33333333-3333-4333-8333-333333333333",
          row_version: 1,
        };
        items.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    await screen.findByText("Billing API");

    await userEvent.click(screen.getByRole("button", { name: "Add component" }));
    await userEvent.type(screen.getByLabelText("Name"), "Search");
    await userEvent.type(screen.getByLabelText("Description"), "Full-text search.");
    await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const row = await rowOf("Search");
    // The list leaves descriptions out; they live in the edit form.
    expect(row).not.toHaveTextContent("Full-text search.");
    expect(row).toHaveTextContent("Active");
    expect(screen.getByRole("status")).toHaveTextContent("Search was added.");
  });

  it("shows the duplicate-name message on 409", async () => {
    listing([api]);
    server.use(
      http.post("/api/v1/components", () =>
        apiError(
          409,
          "component_name_taken",
          "A component with that name already exists.",
        ),
      ),
    );
    renderWithProviders(<ComponentsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
    await userEvent.type(screen.getByLabelText("Name"), "billing api");
    await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("A component with that name already exists."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
  });

  it("sends the GitHub repository and shows a server refusal under the field", async () => {
    listing([api]);
    const sent: unknown[] = [];
    server.use(
      http.post("/api/v1/components", async ({ request }) => {
        sent.push(await request.json());
        if (sent.length === 1) {
          return HttpResponse.json(
            {
              error: {
                code: "validation_error",
                message: "Invalid request.",
                fields: [
                  {
                    field: "github_repo",
                    message: "Enter a GitHub repository, like example-org/example-repo.",
                  },
                ],
              },
            },
            { status: 422 },
          );
        }
        return HttpResponse.json({ ...api, row_version: 1 }, { status: 201 });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
    await userEvent.type(screen.getByLabelText("Name"), "Search");
    await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
    const repo = screen.getByLabelText("GitHub repository");
    expect(repo).toHaveAccessibleDescription(
      "Like example-org/example-repo. Releases with this component look here for their PRs.",
    );
    await userEvent.type(repo, "nope");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Enter a GitHub repository, like example-org/example-repo.",
      ),
    ).toBeInTheDocument();
    expect(repo).toHaveAttribute("aria-invalid", "true");

    await userEvent.clear(repo);
    await userEvent.type(repo, "example-org/example-repo");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ github_repo: "example-org/example-repo" });
  });

  it("captions a row with its repository and edits it", async () => {
    listing([{ ...api, github_repo: "example-org/example-repo" }]);
    const sent: unknown[] = [];
    server.use(
      http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...api, row_version: 3 });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    expect(await screen.findByText("example-org/example-repo")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const repo = screen.getByLabelText("GitHub repository");
    expect(repo).toHaveValue("example-org/example-repo");
    await userEvent.clear(repo);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toEqual([{ row_version: 2, github_repo: "" }]));
  });

  it("archives and restores, keeping the row listed", async () => {
    let current = { ...api };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/components", () => HttpResponse.json([current])),
      http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
        const body = (await request.json()) as {
          row_version: number;
          is_active: boolean;
        };
        expect(body).toEqual({
          row_version: current.row_version,
          is_active: !current.is_active,
        });
        current = {
          ...current,
          is_active: body.is_active,
          row_version: current.row_version + 1,
        };
        return HttpResponse.json(current);
      }),
    );
    renderWithProviders(<ComponentsPage />);
    let row = await rowOf("Billing API");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));

    expect(await screen.findByText("Billing API was archived.")).toBeInTheDocument();
    await waitFor(async () =>
      expect(within(await rowOf("Billing API")).getByText("Archived")).toBeVisible(),
    );
    row = await rowOf("Billing API");
    expect(row).toHaveClass("row-inactive");
    expect(
      within(row).getByText("Archived", { selector: ".status-pill" }),
    ).toHaveAttribute("data-tone", "quiet");

    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Billing API was restored.")).toBeInTheDocument();
    await waitFor(async () =>
      expect(within(await rowOf("Billing API")).getByText("Active")).toBeVisible(),
    );
    expect(
      within(await rowOf("Billing API")).getByText("Active", {
        selector: ".status-pill",
      }),
    ).toHaveAttribute("data-tone", "success");
  });

  it("edit sends row_version and only changed fields", async () => {
    listing([api, legacy]);
    let sent: unknown;
    server.use(
      http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          ...api,
          description: "Billing and invoices.",
          row_version: 3,
        });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    const row = await rowOf("Billing API");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const description = screen.getByLabelText("Description");
    await userEvent.clear(description);
    await userEvent.type(description, "Billing and invoices.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Edit Billing API" })).toBeNull(),
    );
    expect(sent).toEqual({ row_version: 2, description: "Billing and invoices." });
  });

  it("offers Reload when the row went stale", async () => {
    listing([api]);
    server.use(
      http.patch(`/api/v1/components/${api.id}`, () =>
        apiError(
          409,
          "stale_row_version",
          "This was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderWithProviders(<ComponentsPage />);
    const row = await rowOf("Billing API");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Name"), " v2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("This was changed by someone else. Reload and try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("archive sits in its own action group", async () => {
    listing([api]);
    renderWithProviders(<ComponentsPage />);
    await userEvent.click(
      within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
    );
    const group = screen.getByRole("group", { name: "Actions for Billing API" });
    const archive = within(group).getByRole("button", { name: "Archive" });
    expect(screen.getByRole("form", { name: "Edit Billing API" })).not.toContainElement(
      archive,
    );
    expect(archive).toHaveClass("btn-quiet", "btn-small");
    expect(archive).not.toHaveClass("btn-danger-quiet");
  });

  it("archive is disabled while there are unsaved edits", async () => {
    listing([api]);
    let patched = false;
    server.use(
      http.patch(`/api/v1/components/${api.id}`, () => {
        patched = true;
        return HttpResponse.json(api);
      }),
    );
    renderWithProviders(<ComponentsPage />);
    await userEvent.click(
      within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
    );
    const archive = screen.getByRole("button", { name: "Archive" });
    expect(archive).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByText("Save or cancel your changes first.")).toBeNull();

    await userEvent.type(screen.getByLabelText("Name"), " v2");
    expect(archive).toHaveAttribute("aria-disabled", "true");
    const caption = screen.getByText("Save or cancel your changes first.");
    expect(archive).toHaveAccessibleDescription("Save or cancel your changes first.");
    expect(caption).toBeVisible();
    await userEvent.click(archive);
    expect(patched).toBe(false);

    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Billing API");
    expect(archive).toHaveAttribute("aria-disabled", "false");
  });

  it("shows Not set in the secondary style", async () => {
    listing([
      { ...api, team: "Payments", deployment_order: 1 },
      { ...legacy, deployment_method: "bamboo", team: "Payments", deployment_order: 1 },
    ]);
    renderWithProviders(<ComponentsPage />);
    expect(await screen.findByRole("cell", { name: "Not set" })).toHaveClass(
      "cell-unset",
    );
    expect(screen.getByRole("cell", { name: "Bamboo" })).not.toHaveClass("cell-unset");
  });

  it("hides search when there are no components", async () => {
    listing([]);
    renderWithProviders(<ComponentsPage />);
    await screen.findByText("No components yet.");
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryByLabelText("Search components")).toBeNull();
  });

  it("shows the empty state", async () => {
    listing([]);
    renderWithProviders(<ComponentsPage />);
    expect(await screen.findByText("No components yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Add the services and apps your releases deploy."),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  describe("search", () => {
    const gateway: Component = {
      ...api,
      id: "44444444-4444-4444-8444-444444444444",
      name: "Edge Gateway",
      description: "Public entry point.",
    };

    it("searches by name or description, case-insensitively, with a count", async () => {
      listing([api, gateway, legacy]);
      renderWithProviders(<ComponentsPage />);
      await screen.findByText("Billing API");
      expect(screen.getByRole("search")).toBeInTheDocument();

      await userEvent.type(screen.getByLabelText("Search components"), "INVOICES");
      expect(screen.getByText("Billing API")).toBeInTheDocument();
      expect(screen.queryByText("Edge Gateway")).toBeNull();
      expect(screen.getByText("Showing 1 of 3 components")).toBeInTheDocument();

      await userEvent.clear(screen.getByLabelText("Search components"));
      await userEvent.type(screen.getByLabelText("Search components"), "gate");
      expect(screen.getByText("Edge Gateway")).toBeInTheDocument();
      expect(screen.queryByText("Billing API")).toBeNull();
    });

    it("closes the open editor when search filters its row out", async () => {
      listing([api, gateway]);
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(
        within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
      );
      await userEvent.type(screen.getByLabelText("Name"), " v2");
      await userEvent.type(screen.getByLabelText("Search components"), "gate");
      expect(screen.queryByRole("form", { name: /Edit/ })).toBeNull();

      await userEvent.clear(screen.getByLabelText("Search components"));
      const edit = within(await rowOf("Billing API")).getByRole("button", {
        name: "Edit",
      });
      expect(edit).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("form", { name: /Edit/ })).toBeNull();
    });

    it("keeps archived components searchable", async () => {
      listing([api, legacy]);
      renderWithProviders(<ComponentsPage />);
      await screen.findByText("Billing API");
      await userEvent.type(screen.getByLabelText("Search components"), "legacy");
      const row = await rowOf("Legacy Portal");
      expect(row).toHaveTextContent("Archived");
      expect(screen.queryByText("Billing API")).toBeNull();
    });

    it("shows an empty state with Clear search", async () => {
      listing([api, gateway]);
      renderWithProviders(<ComponentsPage />);
      await screen.findByText("Billing API");
      const box = screen.getByLabelText("Search components");
      await userEvent.type(box, "zzz");
      expect(screen.getByText("No components match “zzz”")).toBeInTheDocument();
      expect(
        screen.getByText(
          "Search looks at component names and descriptions, including archived components.",
        ),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(box).toHaveValue("");
      expect(box).toHaveFocus();
      expect(screen.getByText("Billing API")).toBeInTheDocument();
    });

    it("Escape clears the search", async () => {
      listing([api, gateway]);
      renderWithProviders(<ComponentsPage />);
      await screen.findByText("Billing API");
      const box = screen.getByLabelText("Search components");
      await userEvent.type(box, "gate");
      await userEvent.keyboard("{Escape}");
      expect(box).toHaveValue("");
      expect(screen.getByText("Billing API")).toBeInTheDocument();
    });
  });

  describe("team", () => {
    it("shows each component's team, and Not set when it has none", async () => {
      listing([{ ...api, team: "Payments", deployment_method: "bamboo" }, legacy]);
      renderWithProviders(<ComponentsPage />);
      const withTeam = await rowOf("Billing API");
      expect(screen.getByRole("columnheader", { name: "Team" })).toBeInTheDocument();
      expect(within(withTeam).getByRole("cell", { name: "Payments" })).not.toHaveClass(
        "cell-unset",
      );
      const cells = within(await rowOf("Legacy Portal")).getAllByRole("cell");
      const teamCell = cells[3];
      expect(teamCell).toHaveTextContent("Not set");
      expect(teamCell).toHaveClass("cell-unset");
    });

    /** Opens the add form with a name and method filled, ready for a team choice. */
    async function openAdd() {
      await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
      await userEvent.type(screen.getByLabelText("Name"), "Search");
      await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
    }

    function capturePost() {
      const sent: unknown[] = [];
      server.use(
        http.post("/api/v1/components", async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ ...api, row_version: 1 }, { status: 201 });
        }),
      );
      return sent;
    }

    const teamsListing = () =>
      listing([
        { ...api, team: "Payments" },
        { ...legacy, team: "payments" },
        {
          ...api,
          id: "33333333-3333-4333-8333-333333333333",
          name: "Ledger",
          team: "Billing",
        },
        { ...api, id: "44444444-4444-4444-8444-444444444444", name: "Mailer", team: "" },
      ]);

    it("lists No team, every team, then New team…", async () => {
      teamsListing();
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
      const select = screen.getByLabelText("Team");
      expect(
        within(select)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["No team", "Billing", "Payments", "New team…"]);
      expect(select).toHaveDisplayValue("No team");
      expect(screen.queryByLabelText("New team name")).toBeNull();
    });

    it("sends an existing team chosen from the list", async () => {
      teamsListing();
      const sent = capturePost();
      renderWithProviders(<ComponentsPage />);
      await openAdd();
      await userEvent.selectOptions(screen.getByLabelText("Team"), "Payments");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(sent).toEqual([
          {
            name: "Search",
            description: "",
            deployment_method: "bamboo",
            team: "Payments",
            github_repo: "",
            deployment_order: null,
          },
        ]),
      );
    });

    it("creates a new team from New team…", async () => {
      teamsListing();
      const sent = capturePost();
      renderWithProviders(<ComponentsPage />);
      await openAdd();
      await userEvent.selectOptions(screen.getByLabelText("Team"), "New team…");
      const name = screen.getByLabelText("New team name");
      await waitFor(() => expect(name).toHaveFocus());
      expect(name).toHaveAccessibleDescription(
        "Creates a team other components can use.",
      );
      await userEvent.type(name, " Messaging ");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ team: "Messaging" });
    });

    it("asks for a name when New team… is left empty", async () => {
      teamsListing();
      const sent = capturePost();
      renderWithProviders(<ComponentsPage />);
      await openAdd();
      await userEvent.selectOptions(screen.getByLabelText("Team"), "New team…");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Enter a team name.")).toBeInTheDocument();
      expect(screen.getByLabelText("New team name")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      expect(sent).toEqual([]);
    });

    it("switching back from New team… drops the typed name", async () => {
      teamsListing();
      const sent = capturePost();
      renderWithProviders(<ComponentsPage />);
      await openAdd();
      await userEvent.selectOptions(screen.getByLabelText("Team"), "New team…");
      await userEvent.type(screen.getByLabelText("New team name"), "X");
      await userEvent.selectOptions(screen.getByLabelText("Team"), "Billing");
      expect(screen.queryByLabelText("New team name")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ team: "Billing" });
    });

    it("keeps a stored team missing from the list selected", async () => {
      const sent: unknown[] = [];
      server.use(
        http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ ...api, team: "Ops", row_version: 3 });
        }),
      );
      renderWithProviders(
        <ComponentForm
          component={{ ...api, team: "Ops" }}
          teams={[]}
          onDone={() => {}}
        />,
      );
      expect(screen.getByLabelText("Team")).toHaveDisplayValue("Ops");
      await userEvent.type(screen.getByLabelText("Description"), " More.");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).not.toHaveProperty("team");
    });

    it("says when an edit's team was saved with another component's spelling", async () => {
      listing([{ ...api, team: "payments" }]);
      server.use(
        http.patch(`/api/v1/components/${api.id}`, () =>
          HttpResponse.json({ ...api, team: "payments", row_version: 2 }),
        ),
      );
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(
        within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
      );
      await userEvent.selectOptions(screen.getByLabelText("Team"), "New team…");
      await userEvent.type(screen.getByLabelText("New team name"), "Payments");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(
        await screen.findByText(
          "Billing API was saved. Its team is “payments”, the spelling other components already use.",
        ),
      ).toBeInTheDocument();
    });

    it("says when a new component's team was saved with another spelling", async () => {
      listing([{ ...api, team: "Payments" }]);
      server.use(
        http.post("/api/v1/components", () =>
          HttpResponse.json(
            {
              ...api,
              id: "55555555-5555-4555-8555-555555555555",
              name: "Search",
              team: "Payments",
            },
            { status: 201 },
          ),
        ),
      );
      renderWithProviders(<ComponentsPage />);
      await openAdd();
      await userEvent.selectOptions(screen.getByLabelText("Team"), "New team…");
      await userEvent.type(screen.getByLabelText("New team name"), "PAYMENTS");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(
        await screen.findByText(
          "Search was added. Its team is “Payments”, the spelling other components already use.",
        ),
      ).toBeInTheDocument();
    });

    it("edit leaves an untouched team out and sends a cleared one", async () => {
      let current: Component = { ...api, team: "Payments" };
      listing([current]);
      const sent: unknown[] = [];
      server.use(
        http.get("/api/v1/components", () => HttpResponse.json([current])),
        http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
          const body = (await request.json()) as Partial<Component>;
          sent.push(body);
          current = { ...current, ...body, row_version: current.row_version + 1 };
          return HttpResponse.json(current);
        }),
      );
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(
        within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
      );
      expect(screen.getByLabelText("Team")).toHaveDisplayValue("Payments");
      await userEvent.type(screen.getByLabelText("Description"), " More.");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).not.toHaveProperty("team");

      await waitFor(() =>
        expect(screen.queryByRole("form", { name: "Edit Billing API" })).toBeNull(),
      );
      await userEvent.click(
        within(await rowOf("Billing API")).getByRole("button", { name: "Edit" }),
      );
      await userEvent.selectOptions(screen.getByLabelText("Team"), "No team");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1]).toEqual({ row_version: 3, team: "" });
    });
  });

  describe("deployment method", () => {
    it("requires a deployment method when adding", async () => {
      listing([api]);
      let posted = false;
      server.use(
        http.post("/api/v1/components", () => {
          posted = true;
          return HttpResponse.json(api, { status: 201 });
        }),
      );
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
      await userEvent.type(screen.getByLabelText("Name"), "Search");
      expect(screen.getByLabelText("Deployment method")).toHaveDisplayValue(
        "Choose a method",
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Choose a deployment method.")).toBeInTheDocument();
      expect(screen.getByLabelText("Deployment method")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      expect(posted).toBe(false);
    });

    it("sends the chosen deployment method", async () => {
      listing([api]);
      let sent: unknown;
      server.use(
        http.post("/api/v1/components", async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ ...api, row_version: 1 }, { status: 201 });
        }),
      );
      renderWithProviders(<ComponentsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
      await userEvent.type(screen.getByLabelText("Name"), "Search");
      await userEvent.selectOptions(
        screen.getByLabelText("Deployment method"),
        "Azure DevOps Pipeline",
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(sent).toEqual({
          name: "Search",
          description: "",
          deployment_method: "azure_devops_pipeline",
          team: "",
          github_repo: "",
          deployment_order: null,
        }),
      );
    });

    it("shows Not set for components without a method", async () => {
      listing([
        { ...api, team: "Payments", deployment_order: 1 },
        { ...legacy, deployment_method: "bamboo" },
      ]);
      renderWithProviders(<ComponentsPage />);
      expect(await rowOf("Billing API")).toHaveTextContent("Not set");
      expect(await rowOf("Legacy Portal")).toHaveTextContent("Bamboo");
      expect(
        screen.getByRole("columnheader", { name: "Deployment method" }),
      ).toBeInTheDocument();
    });

    it("sets a method on a legacy row from the edit form", async () => {
      listing([api]);
      const sent: unknown[] = [];
      server.use(
        http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ ...api, row_version: 3 });
        }),
      );
      renderWithProviders(<ComponentsPage />);
      const row = await rowOf("Billing API");
      await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
      expect(screen.getByLabelText("Deployment method")).toHaveDisplayValue(
        "Choose a method",
      );
      await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(sent).toEqual([{ row_version: 2, deployment_method: "bamboo" }]),
      );
    });
  });
});

describe("deployment order", () => {
  const numbered: Component = { ...api, deployment_order: 2 };
  const MESSAGE = "Enter a whole number from 1 to 999, or leave it empty.";
  const field = () => screen.getByLabelText("Deployment order");

  /** Opens Billing API's form with every PATCH captured. */
  async function openEdit(component: Component = numbered) {
    const sent: unknown[] = [];
    listing([component]);
    server.use(
      http.patch(`/api/v1/components/${api.id}`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...component, row_version: 3 });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    const row = await rowOf("Billing API");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    return sent;
  }
  const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));

  it.each([
    ["", null],
    ["  ", null],
    ["1", 1],
    [" 07 ", 7],
    ["999", 999],
    ["0", undefined],
    ["1000", undefined],
    ["1.5", undefined],
    ["-1", undefined],
    ["1e2", undefined],
    ["abc", undefined],
  ])("reads %j as %j", (text, expected) => {
    expect(parseDeploymentOrder(text)).toBe(expected);
  });

  it("has a column after Deployment method, and keeps the rows as they came", async () => {
    listing([numbered, { ...legacy, deployment_order: null }]);
    renderWithProviders(<ComponentsPage />);
    const set = within(await rowOf("Billing API")).getAllByRole("cell")[2];
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Name",
      "Deployment method",
      "Deployment order",
      "Team",
      "Status",
      "Actions",
    ]);
    expect(set).toHaveTextContent(/^2$/);
    expect(set).not.toHaveClass("cell-unset");
    const unset = within(await rowOf("Legacy Portal")).getAllByRole("cell")[2];
    expect(unset).toHaveTextContent("Not set");
    expect(unset).toHaveClass("cell-unset");
    const names = screen.getAllByRole("row").slice(1);
    expect(names[0]).toHaveTextContent("Billing API");
    expect(names[1]).toHaveTextContent("Legacy Portal");
  });

  it("is sent when adding a component", async () => {
    let sent: unknown;
    listing([]);
    server.use(
      http.post("/api/v1/components", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...api, row_version: 1 }, { status: 201 });
      }),
    );
    renderWithProviders(<ComponentsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add component" }));
    expect(field()).toHaveAccessibleDescription(
      "Lower numbers deploy first. Leave empty for no set order.",
    );
    await userEvent.type(screen.getByLabelText("Name"), "Search");
    await userEvent.selectOptions(screen.getByLabelText("Deployment method"), "Bamboo");
    await userEvent.type(field(), "3");
    await save();
    await waitFor(() => expect(sent).toMatchObject({ deployment_order: 3 }));
  });

  it("sends only the number when only it changed", async () => {
    const sent = await openEdit();
    expect(field()).toHaveValue("2");
    await userEvent.clear(field());
    await userEvent.type(field(), " 07 ");
    await save();
    await waitFor(() => expect(sent).toEqual([{ row_version: 2, deployment_order: 7 }]));
  });

  it("sends null when it is emptied", async () => {
    const sent = await openEdit();
    await userEvent.clear(field());
    await save();
    await waitFor(() =>
      expect(sent).toEqual([{ row_version: 2, deployment_order: null }]),
    );
  });

  it("is left out when something else changed", async () => {
    const sent = await openEdit();
    await userEvent.type(screen.getByLabelText("GitHub repository"), "example-org/api");
    await save();
    await waitFor(() =>
      expect(sent).toEqual([{ row_version: 2, github_repo: "example-org/api" }]),
    );
  });

  it("closes without a request when the number is only written differently", async () => {
    const sent = await openEdit();
    await userEvent.clear(field());
    await userEvent.type(field(), "02");
    await save();
    await waitFor(() => expect(screen.queryByLabelText("Deployment order")).toBeNull());
    expect(sent).toEqual([]);
  });

  it("refuses anything that is not a whole number in range, until it is retyped", async () => {
    const sent = await openEdit();
    await userEvent.clear(field());
    await userEvent.type(field(), "1.5");
    await save();
    expect(field()).toBeInvalid();
    expect(screen.getByText(MESSAGE)).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.clear(field());
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("shows a refusal from the server on the field", async () => {
    listing([numbered]);
    server.use(
      http.patch(`/api/v1/components/${api.id}`, () =>
        HttpResponse.json(
          {
            error: {
              code: "validation_error",
              message: "Check the highlighted fields.",
              fields: [{ field: "deployment_order", message: MESSAGE }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ComponentsPage />);
    const row = await rowOf("Billing API");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(field(), "5");
    await save();
    expect(await screen.findByText(MESSAGE)).toBeVisible();
    expect(field()).toBeInvalid();
    expect(screen.queryByText("Check the highlighted fields.")).toBeNull();
  });

  it("counts as an unsaved edit", async () => {
    await openEdit();
    const archive = screen.getByRole("button", { name: "Archive" });
    expect(archive).toHaveAttribute("aria-disabled", "false");
    await userEvent.type(field(), "5");
    expect(archive).toHaveAttribute("aria-disabled", "true");
  });
});
