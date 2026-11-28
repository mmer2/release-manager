import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { DestinationsPage } from "./DestinationsPage";

type Destination = components["schemas"]["DestinationOut"];

const make = (n: number, name: string, code: string, active = true): Destination => ({
  id:
    `${n}`.repeat(8) +
    "-" +
    `${n}`.repeat(4) +
    "-4" +
    `${n}`.repeat(3) +
    "-8" +
    `${n}`.repeat(3) +
    "-" +
    `${n}`.repeat(12),
  name,
  code,
  is_active: active,
  created_at: "2026-11-01T09:00:00Z",
  row_version: 1,
  sort_order: n,
});
const eu = make(1, "Europe", "EU");
const au = make(2, "Australia", "AU");
const us = make(3, "United States", "US", false);

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

function listing(items: Destination[]) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/destinations", () => HttpResponse.json(items)),
  );
}

/** A stateful backend: reorder rewrites sort_order and the list follows it. */
function reorderable(initial: Destination[]) {
  let items = [...initial];
  const bodies: { ids: string[]; expected_ids: string[] }[] = [];
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/destinations", () => HttpResponse.json(items)),
    http.post("/api/v1/destinations/reorder", async ({ request }) => {
      const body = (await request.json()) as { ids: string[]; expected_ids: string[] };
      bodies.push(body);
      items = body.ids.map((id, i) => ({
        ...items.find((d) => d.id === id)!,
        sort_order: i + 1,
      }));
      return HttpResponse.json(items);
    }),
  );
  return bodies;
}

const rowOf = async (name: string) =>
  (await screen.findByRole("rowheader", { name })).closest("tr")!;

describe("DestinationsPage", () => {
  it("adds a destination with an upper-cased code", async () => {
    const items = [eu];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/destinations", () => HttpResponse.json(items)),
      http.post("/api/v1/destinations", async ({ request }) => {
        const body = (await request.json()) as { name: string; code: string };
        expect(body.name).toBe("Asia Pacific");
        const created = {
          ...eu,
          ...body,
          code: body.code.toUpperCase(),
          id: "44444444-4444-4444-8444-444444444444",
          sort_order: 2,
        };
        items.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<DestinationsPage />);
    await screen.findByText("Europe");

    await userEvent.click(screen.getByRole("button", { name: "Add destination" }));
    await userEvent.type(screen.getByLabelText("Name"), "Asia Pacific");
    await userEvent.type(screen.getByLabelText("Code"), "apac");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const row = await rowOf("Asia Pacific");
    expect(row).toHaveTextContent("APAC");
    expect(screen.getByRole("status")).toHaveTextContent("Asia Pacific was added.");
  });

  it("moves a destination down and sends the full order", async () => {
    const bodies = reorderable([eu, au, us]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Move Europe down" }),
    );
    await waitFor(() => expect(bodies).toHaveLength(1));
    // The archived row is part of the order, so it is listed too.
    expect(bodies[0]).toEqual({
      ids: [au.id, eu.id, us.id],
      expected_ids: [eu.id, au.id, us.id],
    });
    await waitFor(async () =>
      expect(within(await rowOf("Australia")).getAllByRole("cell")[0]).toHaveTextContent(
        "1",
      ),
    );
  });

  it("disables Move up on the first row and Move down on the last", async () => {
    listing([eu, au, us]);
    renderWithProviders(<DestinationsPage />);
    expect(await screen.findByRole("button", { name: "Move Europe up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("button", { name: "Move Europe down" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Move United States down" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("names the row by destination and keeps the position as a plain cell", async () => {
    listing([eu, au]);
    renderWithProviders(<DestinationsPage />);
    const row = await rowOf("Australia");
    expect(within(row).getByRole("rowheader")).toHaveTextContent("Australia");
    expect(within(row).getAllByRole("cell")[0]).toHaveTextContent("2");
  });

  it("offers Reload when the order went stale", async () => {
    listing([eu, au]);
    server.use(
      http.post("/api/v1/destinations/reorder", () =>
        apiError(
          409,
          "stale_row_version",
          "This was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Move Europe down" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This was changed by someone else.");
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("holds every Move while the edit form is dirty", async () => {
    const bodies = reorderable([eu, au, us]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      within(await rowOf("Europe")).getByRole("button", { name: "Edit" }),
    );
    const moves = [
      screen.getByRole("button", { name: "Move Europe down" }),
      screen.getByRole("button", { name: "Move Australia up" }),
      screen.getByRole("button", { name: "Move Australia down" }),
    ];
    for (const move of moves) {
      expect(move).not.toHaveAttribute("aria-disabled", "true");
      expect(move).not.toHaveAccessibleDescription();
    }

    await userEvent.type(screen.getByLabelText("Name"), " West");
    for (const move of moves) {
      expect(move).toHaveAttribute("aria-disabled", "true");
      expect(move).toHaveAccessibleDescription("Save or cancel your changes first.");
    }
    expect(screen.getAllByText("Save or cancel your changes first.")).toHaveLength(1);

    await userEvent.click(moves[0]);
    await userEvent.click(moves[1]);
    expect(bodies).toHaveLength(0);
    expect(screen.getByLabelText("Name")).toHaveValue("Europe West");
  });

  it("does not send a request when a disabled move is clicked", async () => {
    const bodies = reorderable([eu, au]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Europe up" }));
    expect(bodies).toHaveLength(0);
  });

  it("keeps focus on the moved row's button", async () => {
    reorderable([eu, au, us]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Move Europe down" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move Europe down" })).toHaveFocus(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Move Europe down" }));
    // Europe is now last, so Down is disabled and focus moves to Up.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move Europe up" })).toHaveFocus(),
    );
  });

  it("shows the code-taken message on 409", async () => {
    listing([eu]);
    server.use(
      http.post("/api/v1/destinations", () =>
        apiError(
          409,
          "destination_code_taken",
          "That code is already used by another destination.",
        ),
      ),
    );
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add destination" }));
    await userEvent.type(screen.getByLabelText("Name"), "Elsewhere");
    await userEvent.type(screen.getByLabelText("Code"), "eu");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("That code is already used by another destination."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Code")).toHaveAttribute("aria-invalid", "true");
  });

  it("archives a destination, keeping the row listed", async () => {
    let current = { ...eu };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/destinations", () => HttpResponse.json([current])),
      http.patch(`/api/v1/destinations/${eu.id}`, async ({ request }) => {
        const body = await request.json();
        expect(body).toEqual({ row_version: 1, is_active: false });
        current = { ...current, is_active: false, row_version: 2 };
        return HttpResponse.json(current);
      }),
    );
    renderWithProviders(<DestinationsPage />);
    const row = await rowOf("Europe");
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(await screen.findByText("Europe was archived.")).toBeInTheDocument();
    await waitFor(async () =>
      expect(within(await rowOf("Europe")).getByText("Archived")).toBeVisible(),
    );
  });

  it("archive sits in its own action group", async () => {
    listing([make(1, "Europe", "EU")]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      within(await rowOf("Europe")).getByRole("button", { name: "Edit" }),
    );
    const group = screen.getByRole("group", { name: "Actions for Europe" });
    const archive = within(group).getByRole("button", { name: "Archive" });
    expect(screen.getByRole("form", { name: "Edit Europe" })).not.toContainElement(
      archive,
    );
    expect(archive).toHaveClass("btn-quiet", "btn-small");
  });

  it("archive is disabled while there are unsaved edits", async () => {
    listing([make(1, "Europe", "EU")]);
    let patched = false;
    server.use(
      http.patch(/\/api\/v1\/destinations\/.+/, () => {
        patched = true;
        return HttpResponse.json({});
      }),
    );
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      within(await rowOf("Europe")).getByRole("button", { name: "Edit" }),
    );
    const archive = screen.getByRole("button", { name: "Archive" });
    expect(archive).toHaveAttribute("aria-disabled", "false");
    await userEvent.type(screen.getByLabelText("Name"), " West");
    expect(archive).toHaveAttribute("aria-disabled", "true");
    expect(archive).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(archive);
    expect(patched).toBe(false);
  });

  it("code hint shows the substitution with the current code", async () => {
    listing([make(1, "Europe", "EU")]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add destination" }));
    const code = screen.getByLabelText("Code");
    expect(code).toHaveAccessibleDescription(
      "Runbook steps use it as {{destination.code}}: db_deploy-LIVE_{{destination.code}} becomes db_deploy-LIVE_EU.",
    );
    await userEvent.type(code, "au");
    expect(code).toHaveAccessibleDescription(
      "Runbook steps use it as {{destination.code}}: db_deploy-LIVE_{{destination.code}} becomes db_deploy-LIVE_AU.",
    );
  });

  it("shows the empty state", async () => {
    listing([]);
    renderWithProviders(<DestinationsPage />);
    expect(await screen.findByText("No destinations yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Add the regions or environments releases go to."),
    ).toBeInTheDocument();
  });
});
